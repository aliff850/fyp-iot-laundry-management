"""Protected organization-wide and branch-scoped workspace notifications feed."""

from datetime import datetime, timedelta, timezone
import math
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from branches import _membership
from lpg_operations import (
    _gas_interpretation_from_observation,
    _project_safety_observation,
    _resolve_low_lpg_band,
    _utc_dt,
    _utc_iso,
)
from maintenance_schedules import (
    BUSINESS_TIMEZONE,
    advance_schedule_entries,
    format_interval_label,
    persist_rolled_schedules,
)
from onboarding import _database, _user

router = APIRouter()

MACHINE_FRESH_WINDOW_SECONDS = 45
MACHINE_TYPES = ("washer", "dryer", "washer_dryer")
PERMITTED_ROLES = ("owner", "branch_manager", "machine_maintenance", "lpg_maintenance")
MAX_READ_MARKERS = 200

_CUSTOMER_REPORT_CATEGORY_LABELS: dict[str, str] = {
    "machine_stopped": "Stopped mid-cycle",
    "payment_issue": "Payment or start failure",
    "door_locked": "Door / lid stuck",
    "leak_or_noise": "Leak or unusual noise",
    "not_heating": "Not drying / heating",
    "damaged_or_dirty": "Damaged or dirty",
    "wont_start": "Won't start",
    "other": "Issue reported",
}


def _is_remote_test_run_active(row: dict[str, Any], state: str, now: datetime) -> bool:
    """Return True when a live RUNNING machine was started remotely via operator command."""
    if state != "RUNNING":
        return False
    actor_id = row.get("last_start_actor_id")
    start_at = _utc_dt(row.get("last_start_at"))
    if not actor_id or start_at is None:
        return False
    if (now - start_at) > timedelta(hours=3):
        return False
    last_cycle_finished = _utc_dt(row.get("last_cycle_finished_at"))
    if last_cycle_finished is not None and start_at < (last_cycle_finished - timedelta(seconds=10)):
        return False
    return True


class MarkNotificationsReadRequest(BaseModel):
    last_read_at: datetime | None = None
    read_event_markers: dict[str, str] = Field(default_factory=dict)


def _sanitize_read_markers(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        return {}
    cleaned: dict[str, str] = {}
    for raw_key, raw_val in raw.items():
        if len(cleaned) >= MAX_READ_MARKERS:
            break
        if not isinstance(raw_key, str) or not isinstance(raw_val, str):
            continue
        key = raw_key.strip()[:200]
        val = raw_val.strip()[:64]
        if key and val:
            cleaned[key] = val
    return cleaned


def _load_user_read_state(conn, user_id: UUID) -> tuple[str | None, dict[str, str]]:
    row = conn.execute(
        """select last_read_at, read_event_markers
           from public.user_notification_states
           where user_id = %s""",
        (user_id,),
    ).fetchone()
    if not isinstance(row, dict):
        return None, {}
    return _utc_iso(_utc_dt(row.get("last_read_at"))), _sanitize_read_markers(row.get("read_event_markers"))


def _format_program_label(program_id: Any, programs: dict[str, Any] | None = None) -> str | None:
    if not isinstance(program_id, str) or not program_id.strip():
        return None
    norm = program_id.strip()
    if isinstance(programs, dict):
        entry = programs.get(norm)
        if isinstance(entry, dict):
            custom_name = entry.get("name")
            if isinstance(custom_name, str) and custom_name.strip():
                return custom_name.strip()
    lowered = norm.lower()
    if lowered == "quick":
        return "Quick"
    if lowered == "standard":
        return "Standard"
    cleaned = lowered.replace("_", " ").replace("-", " ").strip()
    return cleaned.title() if cleaned else None


def _permitted_categories(role: str, requested: Literal["all", "machine", "lpg"]) -> list[str]:
    if role == "machine_maintenance":
        if requested == "lpg":
            raise HTTPException(403, "Machine maintenance specialists cannot access LPG notifications")
        return ["machine"]
    if role == "lpg_maintenance":
        if requested == "machine":
            raise HTTPException(403, "LPG maintenance specialists cannot access machine notifications")
        return ["lpg"]
    if requested == "all":
        return ["machine", "lpg"]
    return [requested]


def _resolve_branch_scope_with_schedules(
    conn,
    user_id: UUID,
    organization_id: UUID,
    role: str,
    requested_branch_id: UUID | None,
) -> tuple[list[dict[str, Any]], list[UUID], dict[UUID, str], dict[UUID, Any]]:
    if role == "owner":
        rows = conn.execute(
            "select id, name, maintenance_schedules from public.branches where organization_id=%s order by name, id",
            (organization_id,),
        ).fetchall()
    else:
        rows = conn.execute(
            """select b.id, b.name, b.maintenance_schedules
               from public.branches b
               join public.branch_assignments a
                 on a.branch_id = b.id and a.organization_id = b.organization_id
               where b.organization_id=%s and a.user_id=%s
               order by b.name, b.id""",
            (organization_id, user_id),
        ).fetchall()

    branches = [{"id": str(row["id"]), "name": row["name"]} for row in rows]
    branch_names = {row["id"]: row["name"] for row in rows}
    branch_schedules = {row["id"]: row.get("maintenance_schedules") for row in rows}

    if requested_branch_id is not None:
        if requested_branch_id not in branch_names:
            exists = conn.execute(
                "select 1 from public.branches where id=%s and organization_id=%s",
                (requested_branch_id, organization_id),
            ).fetchone()
            if not exists:
                raise HTTPException(404, "Branch not found")
            raise HTTPException(403, "You are not assigned to this branch")
        return branches, [requested_branch_id], branch_names, branch_schedules

    return branches, [row["id"] for row in rows], branch_names, branch_schedules


def _resolve_branch_scope(
    conn,
    user_id: UUID,
    organization_id: UUID,
    role: str,
    requested_branch_id: UUID | None,
) -> tuple[list[dict[str, Any]], list[UUID], dict[UUID, str]]:
    branches, target_branch_ids, branch_names, _ = _resolve_branch_scope_with_schedules(
        conn, user_id, organization_id, role, requested_branch_id
    )
    return branches, target_branch_ids, branch_names


def _build_machine_summaries_and_events(
    rows: list[dict[str, Any]],
    branch_names: dict[UUID, str],
    now: datetime,
    checked_at_iso: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[tuple[UUID, str], str]]:
    devices: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []
    labels_by_device: dict[tuple[UUID, str], str] = {}

    for row in rows:
        branch_id = row["branch_id"]
        branch_id_str = str(branch_id)
        branch_name = branch_names.get(branch_id, "Branch")
        source_id = row["source_id"]
        label = row.get("label") or source_id
        labels_by_device[(branch_id, source_id)] = label

        cloud_seen_at = _utc_dt(row.get("cloud_seen_at"))
        gateway_seen_at = _utc_dt(row.get("gateway_seen_at"))
        fresh = bool(cloud_seen_at and (now - cloud_seen_at) <= timedelta(seconds=MACHINE_FRESH_WINDOW_SECONDS))
        freshness = "fresh" if fresh else ("stale" if cloud_seen_at else "unknown")

        raw_payload = row.get("state_payload")
        payload = raw_payload if (fresh and isinstance(raw_payload, dict)) else None
        raw_state = payload.get("state") if payload else None
        state = str(raw_state).strip().upper() if raw_state else "UNKNOWN"
        fault_code = payload.get("fault_code") if payload else None
        settings = payload.get("settings") if (payload and isinstance(payload.get("settings"), dict)) else {}
        programs = payload.get("programs") if (payload and isinstance(payload.get("programs"), dict)) else {}
        program_id = settings.get("program_id") if isinstance(settings, dict) else None
        sample_dt = gateway_seen_at or cloud_seen_at
        sample_at_iso = _utc_iso(sample_dt) or checked_at_iso
        is_test_run = _is_remote_test_run_active(row, state, now) if fresh else False

        devices.append({
            "branch_id": branch_id_str,
            "branch_name": branch_name,
            "source_id": source_id,
            "label": label,
            "type": row["device_type"],
            "status": str(row.get("status") or "active"),
            "maintenance_mode": state == "MAINTENANCE",
            "is_test_run": is_test_run,
            "freshness": freshness,
            "state": state,
            "fault_code": fault_code,
            "program_id": program_id,
            "lpg_percent": None,
            "ppm_calibrated": False,
            "gas_condition": None,
            "estimated_ppm": None,
            "sample_at": _utc_iso(sample_dt),
        })

        if not fresh:
            continue

        active_inc_id = str(row["active_incident_id"]) if row.get("active_incident_id") else None

        if state == "ERROR":
            detail = f"{label} reported fault {fault_code}" if fault_code else f"{label} entered fault state"
            events.append({
                "id": f"live:{branch_id_str}:machine:{source_id}:error",
                "branch_id": branch_id_str,
                "branch_name": branch_name,
                "category": "machine",
                "kind": "machine_fault",
                "severity": "negative",
                "title": "Machine fault",
                "detail": detail,
                "source_id": source_id,
                "device_label": label,
                "incident_id": active_inc_id,
                "occurred_at": sample_at_iso,
                "active": True,
            })
        elif state == "MAINTENANCE":
            detail = (
                f"{label} under maintenance ({fault_code})"
                if fault_code
                else f"{label} is undergoing maintenance"
            )
            events.append({
                "id": f"live:{branch_id_str}:machine:{source_id}:maintenance",
                "branch_id": branch_id_str,
                "branch_name": branch_name,
                "category": "machine",
                "kind": "machine_maintenance",
                "severity": "warning",
                "title": "Machine under maintenance",
                "detail": detail,
                "source_id": source_id,
                "device_label": label,
                "incident_id": active_inc_id,
                "occurred_at": sample_at_iso,
                "active": True,
            })
        elif state == "RUNNING":
            prog = _format_program_label(program_id, programs)
            if is_test_run:
                title = "Test run started"
                detail = f"Test run with {label} started {prog}" if prog else f"Test run with {label} started"
            else:
                title = "Machine running"
                detail = f"{label} is running {prog}" if prog else f"{label} is running"
            events.append({
                "id": f"live:{branch_id_str}:machine:{source_id}:running",
                "branch_id": branch_id_str,
                "branch_name": branch_name,
                "category": "machine",
                "kind": "machine_running",
                "severity": "info",
                "title": title,
                "detail": detail,
                "source_id": source_id,
                "device_label": label,
                "is_test_run": is_test_run,
                "occurred_at": sample_at_iso,
                "active": True,
            })

    return devices, events, labels_by_device


def _build_lpg_summaries_and_events(
    rows: list[dict[str, Any]],
    branch_names: dict[UUID, str],
    now: datetime,
    checked_at_iso: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    devices: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []

    for row in rows:
        branch_id = row["branch_id"]
        branch_id_str = str(branch_id)
        branch_name = branch_names.get(branch_id, "Branch")
        source_id = row["source_id"]
        label = row.get("label") or source_id

        obs = _project_safety_observation(row, now)
        quality = (obs or {}).get("quality") or {}
        device_status = str(row.get("status") or "active").strip().lower()
        is_maint = (
            device_status == "maintenance"
            or bool(obs and obs["freshness"] in ("fresh", "stale") and quality.get("maintenance_mode") is True)
        )
        fresh = bool(obs and obs.get("freshness") == "fresh")
        live_ok = bool(obs and obs.get("freshness") in ("fresh", "stale"))
        values = (obs or {}).get("values") or {}
        raw_branch_alerts = row.get("branch_lpg_alert_settings")
        if isinstance(raw_branch_alerts, dict):
            lpg_cfg = {
                "gas_warn_ppm": raw_branch_alerts.get("gas_warn_ppm"),
                "gas_crit_ppm": raw_branch_alerts.get("gas_crit_ppm"),
                "low_lpg_warn_kg": raw_branch_alerts.get("low_lpg_warn_kg"),
                "low_lpg_crit_kg": raw_branch_alerts.get("low_lpg_crit_kg"),
            }
        else:
            lpg_cfg = {
                "gas_warn_ppm": row.get("gas_warn_ppm"),
                "gas_crit_ppm": row.get("gas_crit_ppm"),
                "low_lpg_warn_kg": row.get("low_lpg_warn_kg"),
                "low_lpg_crit_kg": row.get("low_lpg_crit_kg"),
            }
        gas_info = _gas_interpretation_from_observation(obs, lpg_cfg)
        ppm_calibrated = bool(gas_info.get("ppm_calibrated"))
        sample_at_iso = (obs or {}).get("sample_at") or checked_at_iso
        pct = values.get("lpg_percent") if live_ok else None
        weight_kg = values.get("lpg_weight_kg") if live_ok else None
        scale_fault = bool(
            fresh
            and not is_maint
            and (quality.get("weight_valid") is False or quality.get("scale_fault") is True)
        )
        low_band = _resolve_low_lpg_band(values, lpg_cfg) if (live_ok and not is_maint) else None

        devices.append({
            "branch_id": branch_id_str,
            "branch_name": branch_name,
            "source_id": source_id,
            "label": label,
            "type": "lpg_edge_node",
            "status": device_status,
            "maintenance_mode": is_maint,
            "freshness": obs.get("freshness") if obs else "unknown",
            "state": "UNKNOWN",
            "fault_code": None,
            "program_id": None,
            "weight_valid": not scale_fault and quality.get("weight_valid") is not False,
            "lpg_percent": pct,
            "ppm_calibrated": ppm_calibrated,
            "gas_condition": gas_info.get("gas_condition") if (fresh and ppm_calibrated) else None,
            "estimated_ppm": gas_info.get("estimated_ppm") if (fresh and ppm_calibrated) else None,
            "sample_at": obs.get("sample_at") if obs else None,
        })

        if is_maint:
            events.append({
                "id": f"live:{branch_id_str}:lpg:{source_id}:maintenance",
                "branch_id": branch_id_str,
                "branch_name": branch_name,
                "category": "lpg",
                "kind": "lpg_maintenance",
                "severity": "warning",
                "title": "LPG undergoing maintenance",
                "detail": f"{label} is undergoing maintenance",
                "source_id": source_id,
                "device_label": label,
                "occurred_at": sample_at_iso,
                "active": True,
            })

        active_inc_id = str(row["active_incident_id"]) if row.get("active_incident_id") else None

        if live_ok and not is_maint and low_band in ("critical", "low"):
            has_weight = isinstance(weight_kg, (int, float)) and math.isfinite(weight_kg)
            using_weight_cfg = lpg_cfg.get("low_lpg_warn_kg") is not None or lpg_cfg.get("low_lpg_crit_kg") is not None
            detail_val = (
                f"{label} at {weight_kg:.2f} kg remaining"
                if (using_weight_cfg and has_weight)
                else (
                    f"{label} at {pct:.1f}% remaining"
                    if isinstance(pct, (int, float)) and math.isfinite(pct)
                    else f"{label} below configured LPG threshold"
                )
            )
            if low_band == "critical":
                events.append({
                    "id": f"live:{branch_id_str}:lpg:{source_id}:critical",
                    "branch_id": branch_id_str,
                    "branch_name": branch_name,
                    "category": "lpg",
                    "kind": "lpg_critical",
                    "severity": "negative",
                    "title": "LPG gas critically low",
                    "detail": detail_val,
                    "source_id": source_id,
                    "device_label": label,
                    "incident_id": active_inc_id,
                    "occurred_at": sample_at_iso,
                    "active": True,
                })
            elif low_band == "low":
                events.append({
                    "id": f"live:{branch_id_str}:lpg:{source_id}:low",
                    "branch_id": branch_id_str,
                    "branch_name": branch_name,
                    "category": "lpg",
                    "kind": "lpg_low",
                    "severity": "warning",
                    "title": "LPG gas level low",
                    "detail": detail_val,
                    "source_id": source_id,
                    "device_label": label,
                    "incident_id": active_inc_id,
                    "occurred_at": sample_at_iso,
                    "active": True,
                })

        if fresh:
            gas_cond = str(gas_info.get("gas_condition") or "")
            est_ppm = gas_info.get("estimated_ppm")
            if gas_cond == "critical" and isinstance(est_ppm, (int, float)):
                events.append({
                    "id": f"live:{branch_id_str}:lpg:{source_id}:gas_critical",
                    "branch_id": branch_id_str,
                    "branch_name": branch_name,
                    "category": "lpg",
                    "kind": "lpg_gas_critical",
                    "severity": "negative",
                    "title": "LPG gas leak critical",
                    "detail": f"{label} estimated {est_ppm:.0f} ppm (MQ-6)",
                    "source_id": source_id,
                    "device_label": label,
                    "incident_id": active_inc_id,
                    "occurred_at": sample_at_iso,
                    "active": True,
                })
            elif gas_cond == "warning" and isinstance(est_ppm, (int, float)):
                events.append({
                    "id": f"live:{branch_id_str}:lpg:{source_id}:gas_warning",
                    "branch_id": branch_id_str,
                    "branch_name": branch_name,
                    "category": "lpg",
                    "kind": "lpg_gas_warning",
                    "severity": "warning",
                    "title": "LPG gas elevated",
                    "detail": f"{label} estimated {est_ppm:.0f} ppm (MQ-6)",
                    "source_id": source_id,
                    "device_label": label,
                    "incident_id": active_inc_id,
                    "occurred_at": sample_at_iso,
                    "active": True,
                })

        if scale_fault:
            scale_detail = (
                f"{label} reported negative scale reading; check tare or load cell"
                if quality.get("scale_fault_reason") == "negative_weight"
                else f"{label} reported an invalid scale reading; check wiring or tare"
            )
            events.append({
                "id": f"live:{branch_id_str}:lpg:{source_id}:scale_fault",
                "branch_id": branch_id_str,
                "branch_name": branch_name,
                "category": "lpg",
                "kind": "lpg_scale_fault",
                "severity": "warning",
                "title": "LPG scale fault",
                "detail": scale_detail,
                "source_id": source_id,
                "device_label": label,
                "occurred_at": sample_at_iso,
                "active": True,
            })

    return devices, events


def _build_cycle_events(
    rows: list[dict[str, Any]],
    branch_names: dict[UUID, str],
    labels_by_device: dict[tuple[UUID, str], str],
    checked_at_iso: str,
) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for row in rows:
        branch_id = row["branch_id"]
        branch_id_str = str(branch_id)
        branch_name = branch_names.get(branch_id, "Branch")
        source_id = row["source_id"]
        label = row.get("label") or labels_by_device.get((branch_id, source_id)) or source_id
        outcome = str(row.get("outcome") or "").strip().lower()
        prog = _format_program_label(row.get("program_id")) or "cycle"
        dur_s = int(row.get("running_seconds") or 0)
        is_test_run = bool(row.get("is_test_run"))
        prefix = f"Test run with {label}" if is_test_run else label
        occurred_at = (
            _utc_iso(_utc_dt(row.get("finished_at")))
            or _utc_iso(_utc_dt(row.get("started_at")))
            or checked_at_iso
        )

        if outcome in ("fault", "faulted", "error"):
            kind, severity = "machine_fault", "negative"
            title = "Test run fault" if is_test_run else "Machine fault"
            detail = f"{prefix} stopped with fault during {prog} ({dur_s} s)"
        elif outcome == "completed":
            kind, severity = "machine_completed", "positive"
            title = "Test run completed" if is_test_run else "Cycle completed"
            detail = f"{prefix} finished {prog} ({dur_s} s)"
        else:
            kind, severity = "machine_stopped", "neutral"
            title = "Test run stopped" if is_test_run else "Cycle stopped"
            detail = f"{prefix} stopped {prog} ({dur_s} s)"

        events.append({
            "id": f"cycle:{branch_id_str}:{row['cycle_id']}:{outcome or 'event'}",
            "branch_id": branch_id_str,
            "branch_name": branch_name,
            "category": "machine",
            "kind": kind,
            "severity": severity,
            "title": title,
            "detail": detail,
            "source_id": source_id,
            "device_label": label,
            "is_test_run": is_test_run,
            "occurred_at": occurred_at,
            "active": False,
        })
    return events


def _build_customer_report_events(
    rows: list[dict[str, Any]],
    branch_names: dict[UUID, str],
    checked_at_iso: str,
) -> list[dict[str, Any]]:
    """Build non-PII machine-domain notification events from customer problem reports."""
    events: list[dict[str, Any]] = []
    for row in rows:
        report_id = str(row["id"])
        branch_id = row["branch_id"]
        branch_id_str = str(branch_id)
        branch_name = branch_names.get(branch_id, "Branch")
        source_id = str(row.get("source_id") or "")
        asset_name = str(row.get("asset_name") or source_id or "Machine").strip()
        ref_code = str(row.get("reference_code") or "RPT").strip()
        category_key = str(row.get("category") or "other").strip().lower()
        cat_label = _CUSTOMER_REPORT_CATEGORY_LABELS.get(
            category_key, category_key.replace("_", " ").capitalize()
        )
        status = str(row.get("status") or "received").strip().lower()
        active = status in ("received", "investigating")
        if active:
            severity = "warning"
            title = "Customer report received"
            detail = f"{asset_name} — {cat_label} ({ref_code})"
        elif status == "resolved":
            severity = "positive"
            title = "Customer report resolved"
            detail = f"{asset_name} — {cat_label} ({ref_code}) resolved"
        else:
            severity = "neutral"
            title = "Customer report dismissed"
            detail = f"{asset_name} — {cat_label} ({ref_code}) dismissed"

        events.append(
            {
                "id": f"report:{report_id}",
                "branch_id": branch_id_str,
                "branch_name": branch_name,
                "category": "machine",
                "kind": "customer_report",
                "severity": severity,
                "title": title,
                "detail": detail,
                "source_id": source_id,
                "device_label": asset_name,
                "report_id": report_id,
                "reference_code": ref_code,
                "href": f"/branches/{branch_id_str}/customer-reports",
                "occurred_at": _utc_iso(_utc_dt(row.get("created_at"))) or checked_at_iso,
                "active": active,
            }
        )
    return events


def _build_incident_events(
    rows: list[dict[str, Any]],
    branch_names: dict[UUID, str],
    checked_at_iso: str,
) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for row in rows:
        inc_id = str(row["id"])
        branch_id = row["branch_id"]
        branch_id_str = str(branch_id)
        branch_name = branch_names.get(branch_id, "Branch")
        domain = str(row.get("domain") or "machine").strip().lower()
        condition_key = str(row.get("condition_key") or "").strip().lower()
        sev_raw = str(row.get("severity") or "critical").strip().lower()
        fault_code = row.get("fault_code")
        asset_name = row.get("asset_name") or row.get("source_id") or "Device"
        summary = str(row.get("summary") or "").strip()
        is_active = (
            row.get("edge_condition_state") == "active"
            and row.get("workflow_state") != "resolved"
        )
        opened_dt = _utc_dt(row.get("opened_at"))
        last_dt = _utc_dt(row.get("last_sample_at"))
        effective_dt = (
            max(opened_dt, last_dt)
            if (is_active and opened_dt and last_dt)
            else (last_dt if (is_active and last_dt) else (opened_dt or last_dt))
        )
        occurred_at = _utc_iso(effective_dt) or checked_at_iso

        if domain == "machine":
            kind = "machine_fault"
            category = "machine"
            severity = "negative" if sev_raw == "critical" else "warning"
            title = "Machine fault"
            if fault_code and summary and str(fault_code) not in summary:
                detail = f"{asset_name} ({fault_code}) — {summary}"
            elif summary:
                detail = f"{asset_name} — {summary}"
            elif fault_code:
                detail = f"{asset_name} reported fault {fault_code}"
            else:
                detail = f"{asset_name} entered fault state"
        else:
            category = "lpg"
            severity = "negative" if sev_raw == "critical" else "warning"
            if condition_key == "gas_concentration":
                kind = "lpg_gas_critical" if sev_raw == "critical" else "lpg_gas_warning"
                title = "LPG gas leak critical" if sev_raw == "critical" else "LPG gas elevated"
            elif condition_key == "lpg_scale_fault":
                kind = "lpg_scale_fault"
                title = "LPG scale fault"
            else:
                kind = "lpg_critical" if sev_raw == "critical" else "lpg_low"
                title = "LPG gas critically low" if sev_raw == "critical" else "LPG gas level low"
            detail = f"{asset_name} — {summary}" if summary else asset_name

        events.append({
            "id": f"incident:{inc_id}",
            "branch_id": branch_id_str,
            "branch_name": branch_name,
            "category": category,
            "kind": kind,
            "severity": severity,
            "title": title,
            "detail": detail,
            "source_id": row.get("source_id"),
            "device_label": asset_name,
            "incident_id": inc_id,
            "occurred_at": occurred_at,
            "active": is_active,
        })
    return events


def _build_machine_maintenance_command_events(
    rows: list[dict[str, Any]],
    branch_names: dict[UUID, str],
    machine_devs: list[dict[str, Any]],
    checked_at_iso: str,
) -> tuple[list[dict[str, Any]], set[tuple[str, str]]]:
    live_maint_keys = {
        (d["branch_id"], d["source_id"])
        for d in machine_devs
        if d.get("state") == "MAINTENANCE"
    }
    covered_active_keys: set[tuple[str, str]] = set()
    events: list[dict[str, Any]] = []

    for row in rows:
        cmd_id = str(row["id"])
        branch_id = row["branch_id"]
        branch_id_str = str(branch_id)
        branch_name = branch_names.get(branch_id, "Branch")
        source_id = row["source_id"]
        label = row.get("label") or source_id
        actor_name = str(row.get("actor_name") or "").strip()
        occurred_at = (
            _utc_iso(_utc_dt(row.get("result_at")))
            or _utc_iso(_utc_dt(row.get("issued_at")))
            or checked_at_iso
        )
        key = (branch_id_str, source_id)
        is_active = key in live_maint_keys and key not in covered_active_keys
        if is_active:
            covered_active_keys.add(key)

        detail = (
            f"{label} set to maintenance mode by {actor_name}"
            if actor_name
            else f"{label} set to maintenance mode"
        )
        events.append({
            "id": f"maintcmd:{cmd_id}",
            "branch_id": branch_id_str,
            "branch_name": branch_name,
            "category": "machine",
            "kind": "machine_maintenance",
            "severity": "warning",
            "title": "Machine set to maintenance",
            "detail": detail,
            "source_id": source_id,
            "device_label": label,
            "incident_id": str(row["active_incident_id"]) if row.get("active_incident_id") else None,
            "occurred_at": occurred_at,
            "active": is_active,
        })
    return events, covered_active_keys


def _build_machine_maintenance_log_events(
    rows: list[dict[str, Any]],
    branch_names: dict[UUID, str],
    checked_at_iso: str,
) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for row in rows:
        log_id = str(row["id"])
        branch_id = row["branch_id"]
        branch_id_str = str(branch_id)
        branch_name = branch_names.get(branch_id, "Branch")
        source_id = row["source_id"]
        asset_name = row.get("asset_name") or source_id
        error_code = str(row.get("error_code") or "MAINT").strip()
        tech_name = str(row.get("technician_name") or "Technician").strip()
        ref_code = str(row.get("reference_code") or "").strip()
        outcome = str(row.get("outcome") or "completed").strip().lower()
        is_completed = outcome == "completed"
        occurred_at = _utc_iso(_utc_dt(row.get("created_at"))) or checked_at_iso

        events.append({
            "id": f"maintlog:{log_id}",
            "branch_id": branch_id_str,
            "branch_name": branch_name,
            "category": row.get("domain") or "machine",
            "kind": "machine_maintenance_logged",
            "severity": "positive" if is_completed else "warning",
            "title": "Maintenance completed" if is_completed else "Maintenance logged",
            "detail": f"{asset_name} ({error_code}) serviced by {tech_name}",
            "reference_code": ref_code or None,
            "source_id": source_id,
            "device_label": asset_name,
            "incident_id": str(row["incident_id"]) if row.get("incident_id") else None,
            "occurred_at": occurred_at,
            "active": False,
        })
    return events


def _build_lpg_maintenance_session_events(
    rows: list[dict[str, Any]],
    branch_names: dict[UUID, str],
    checked_at_iso: str,
) -> tuple[list[dict[str, Any]], set[tuple[str, str]]]:
    events: list[dict[str, Any]] = []
    covered_active_keys: set[tuple[str, str]] = set()
    for row in rows:
        sess_id = str(row["id"])
        branch_id = row["branch_id"]
        branch_id_str = str(branch_id)
        branch_name = branch_names.get(branch_id, "Branch")
        source_id = row["source_id"]
        label = row.get("label") or source_id
        status = str(row.get("status") or "").strip().lower()
        sess_kind = str(row.get("session_kind") or "tank_swap").strip().lower()
        action_label = "tank swap" if sess_kind == "tank_swap" else "maintenance"
        started_by = str(row.get("started_by_label") or "Staff").strip()
        completed_by = str(row.get("completed_by_label") or started_by).strip()
        note = str(row.get("service_note") or "").strip()

        if status == "active":
            covered_active_keys.add((branch_id_str, source_id))
            occurred_at = _utc_iso(_utc_dt(row.get("started_at"))) or checked_at_iso
            detail = f"{label} {action_label} started by {started_by}"
            if note:
                detail = f"{detail} ({note})"
            events.append({
                "id": f"lpgmaint:{sess_id}:active",
                "branch_id": branch_id_str,
                "branch_name": branch_name,
                "category": "lpg",
                "kind": "lpg_maintenance",
                "severity": "warning",
                "title": "LPG undergoing maintenance",
                "detail": detail,
                "source_id": source_id,
                "device_label": label,
                "occurred_at": occurred_at,
                "active": True,
            })
        elif status == "completed":
            occurred_at = _utc_iso(_utc_dt(row.get("started_at"))) or checked_at_iso
            detail = f"{label} {action_label} started by {started_by}"
            if note:
                detail = f"{detail} ({note})"
            events.append({
                "id": f"lpgmaint:{sess_id}",
                "branch_id": branch_id_str,
                "branch_name": branch_name,
                "category": "lpg",
                "kind": "lpg_maintenance",
                "severity": "warning",
                "title": "LPG set to maintenance",
                "detail": detail,
                "source_id": source_id,
                "device_label": label,
                "occurred_at": occurred_at,
                "active": False,
            })
    return events, covered_active_keys


@router.get("/notifications")
def get_notifications(
    category: Literal["all", "machine", "lpg"] = "all",
    branch_id: UUID | None = None,
    limit: int = Query(default=100, ge=1, le=200),
    user=Depends(_user),
):
    now = datetime.now(timezone.utc)
    checked_at_iso = _utc_iso(now) or now.isoformat().replace("+00:00", "Z")

    with _database(read_only=True) as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active":
            raise HTTPException(403, "An active membership is required")
        role = member["role"]
        if role not in PERMITTED_ROLES:
            raise HTTPException(403, f"Action not permitted for role {role}")

        allowed_categories = _permitted_categories(role, category)
        organization_id = member["organization_id"]
        branches, target_branch_ids, branch_names, branch_schedules = _resolve_branch_scope_with_schedules(
            conn, user["id"], organization_id, role, branch_id
        )
        rolled_schedules: list[tuple[UUID, list[dict[str, Any]]]] = []
        saved_last_read_at, saved_read_markers = _load_user_read_state(conn, user["id"])

        if not target_branch_ids:
            return {
                "checked_at": checked_at_iso,
                "organization_id": str(organization_id),
                "role": role,
                "branches": branches,
                "devices": [],
                "events": [],
                "last_read_at": saved_last_read_at,
                "read_event_markers": saved_read_markers,
            }

        devices: list[dict[str, Any]] = []
        events: list[dict[str, Any]] = []
        live_events: list[dict[str, Any]] = []
        covered_active_machine_maint: set[tuple[str, str]] = set()
        covered_active_lpg_maint: set[tuple[str, str]] = set()
        labels_by_device: dict[tuple[UUID, str], str] = {}

        if "machine" in allowed_categories:
            machine_rows = conn.execute(
                """select d.id, d.branch_id, d.source_id, d.device_type, d.source_kind, d.label, d.status,
                          m.state_payload, m.cloud_seen_at, m.gateway_seen_at,
                          inc.id as active_incident_id,
                          last_start.actor_user_id as last_start_actor_id,
                          last_start.start_at as last_start_at,
                          last_cycle.finished_at as last_cycle_finished_at
                   from public.devices d
                   left join public.machine_latest m on m.device_id = d.id
                   left join lateral (
                       select id from public.incidents inc
                       where inc.device_id = d.id
                         and (inc.edge_condition_state = 'active' or inc.workflow_state <> 'resolved')
                       order by inc.opened_at desc
                       limit 1
                   ) inc on true
                   left join lateral (
                       select c.actor_user_id,
                              coalesce(c.result_at, c.dispatched_at, c.issued_at) as start_at
                       from public.machine_commands c
                       where c.device_id = d.id
                         and c.action = 'start'
                         and c.status = 'succeeded'
                       order by coalesce(c.result_at, c.dispatched_at, c.issued_at) desc, c.id desc
                       limit 1
                   ) last_start on true
                   left join lateral (
                       select mc.finished_at
                       from public.machine_cycles mc
                       where mc.device_id = d.id
                       order by mc.finished_at desc, mc.started_at desc
                       limit 1
                   ) last_cycle on true
                   where d.organization_id = %s
                     and d.branch_id = any(%s)
                     and d.status = 'active'
                     and d.device_type = any(%s)
                   order by d.branch_id, d.device_type, d.label, d.source_id""",
                (organization_id, target_branch_ids, list(MACHINE_TYPES)),
            ).fetchall()
            machine_devs, machine_live_events, labels_by_device = _build_machine_summaries_and_events(
                machine_rows, branch_names, now, checked_at_iso
            )
            devices.extend(machine_devs)
            live_events.extend(machine_live_events)

            cycle_rows = conn.execute(
                """select c.cycle_id, c.branch_id, d.source_id, d.label, c.program_id,
                          c.running_seconds, c.outcome, c.started_at, c.finished_at,
                          exists (
                              select 1
                              from public.machine_commands mc
                              where mc.device_id = c.device_id
                                and mc.action = 'start'
                                and mc.status = 'succeeded'
                                and mc.actor_user_id is not null
                                and coalesce(mc.result_at, mc.dispatched_at, mc.issued_at)
                                    between c.started_at - interval '60 seconds' and c.finished_at
                          ) as is_test_run
                   from public.machine_cycles c
                   join public.devices d on d.id = c.device_id
                   where c.organization_id = %s
                     and c.branch_id = any(%s)
                   order by c.finished_at desc, c.started_at desc
                   limit %s""",
                (organization_id, target_branch_ids, limit),
            ).fetchall()
            events.extend(_build_cycle_events(cycle_rows, branch_names, labels_by_device, checked_at_iso))

            maint_cmd_rows = conn.execute(
                """select c.id, c.branch_id, d.source_id, d.label, c.issued_at, c.result_at,
                          p.full_name as actor_name, inc.id as active_incident_id
                   from public.machine_commands c
                   join public.devices d on d.id = c.device_id
                   left join public.profiles p on p.user_id = c.actor_user_id
                   left join lateral (
                       select id from public.incidents inc
                       where inc.device_id = d.id
                         and inc.edge_condition_state = 'active'
                       order by inc.opened_at desc
                       limit 1
                   ) inc on true
                   where c.organization_id = %s
                     and c.branch_id = any(%s)
                     and c.action = 'start_maintenance'
                     and c.status = 'succeeded'
                   order by coalesce(c.result_at, c.issued_at) desc, c.id desc
                   limit %s""",
                (organization_id, target_branch_ids, limit),
            ).fetchall()
            maint_cmd_events, covered_active_machine_maint = _build_machine_maintenance_command_events(
                maint_cmd_rows, branch_names, machine_devs, checked_at_iso
            )
            events.extend(maint_cmd_events)

            report_rows = conn.execute(
                """select id, reference_code, branch_id, source_id, asset_name,
                          category, status, created_at
                   from public.customer_reports
                   where organization_id = %s
                     and branch_id = any(%s)
                   order by created_at desc, id desc
                   limit %s""",
                (organization_id, target_branch_ids, limit),
            ).fetchall()
            events.extend(_build_customer_report_events(report_rows, branch_names, checked_at_iso))

            today_myt = now.astimezone(BUSINESS_TIMEZONE).date()
            today_iso = today_myt.isoformat()
            due_start_utc = datetime(
                today_myt.year,
                today_myt.month,
                today_myt.day,
                0,
                0,
                0,
                tzinfo=BUSINESS_TIMEZONE,
            ).astimezone(timezone.utc)
            due_start_iso = _utc_iso(due_start_utc) or checked_at_iso

            for b_id in target_branch_ids:
                raw_sched = branch_schedules.get(b_id)
                if not raw_sched:
                    continue
                entries, changed = advance_schedule_entries(raw_sched, today_myt)
                if changed:
                    rolled_schedules.append((b_id, entries))
                b_name = branch_names.get(b_id, "Branch")
                for entry in entries:
                    if entry["next_due_date"] != today_iso:
                        continue
                    interval_text = format_interval_label(int(entry["interval_days"])).lower()
                    for sid in entry["machine_source_ids"]:
                        label = labels_by_device.get((b_id, sid), sid)
                        events.append(
                            {
                                "id": f"maint-due:{b_id}:{entry['id']}:{sid}:{today_iso}",
                                "category": "machine",
                                "kind": "machine_maintenance_due",
                                "severity": "warning",
                                "active": True,
                                "branch_id": str(b_id),
                                "branch_name": b_name,
                                "source_id": sid,
                                "asset_name": label,
                                "title": f"Maintenance Due for {label}",
                                "detail": f"Scheduled {interval_text} maintenance is due today ({today_iso}) for {label} ({sid}).",
                                "occurred_at": due_start_iso,
                                "href": f"/branches/{b_id}/machines",
                            }
                        )

        maint_log_rows = conn.execute(
            """select id, reference_code, branch_id, source_id, asset_name,
                      domain, log_kind,
                      incident_id, error_code, technician_name, outcome, created_at
               from public.machine_maintenance_logs
               where organization_id = %s
                 and branch_id = any(%s)
                 and domain = any(%s)
               order by created_at desc, id desc
               limit %s""",
            (organization_id, target_branch_ids, allowed_categories, limit),
        ).fetchall()
        events.extend(_build_machine_maintenance_log_events(maint_log_rows, branch_names, checked_at_iso))

        if "lpg" in allowed_categories:
            lpg_rows = conn.execute(
                """select d.id, d.branch_id, d.source_id, d.source_kind, d.label, d.capacity_kg, d.status,
                          o.record_id, o.gateway_receipt_at, o.source_recorded_at,
                          o.cloud_received_at, o.payload, o.quality,
                          b.lpg_alert_settings as branch_lpg_alert_settings,
                          inc.id as active_incident_id
                   from public.devices d
                   join public.branches b on b.id = d.branch_id and b.organization_id = d.organization_id
                   left join public.lpg_latest o on o.device_id = d.id
                   left join lateral (
                       select id from public.incidents inc
                       where inc.device_id = d.id
                         and (inc.edge_condition_state = 'active' or inc.workflow_state <> 'resolved')
                       order by inc.opened_at desc
                       limit 1
                   ) inc on true
                   where d.organization_id = %s
                     and d.branch_id = any(%s)
                     and d.status in ('active', 'maintenance')
                     and d.device_type = 'lpg_edge_node'
                   order by d.branch_id, d.label, d.source_id, d.id""",
                (organization_id, target_branch_ids),
            ).fetchall()
            lpg_devs, lpg_events = _build_lpg_summaries_and_events(
                lpg_rows, branch_names, now, checked_at_iso
            )
            devices.extend(lpg_devs)
            live_events.extend(lpg_events)

            lpg_maint_rows = conn.execute(
                """select s.id, s.branch_id, s.source_id, d.label, s.status, s.session_kind,
                          s.started_by_label, s.completed_by_label, s.service_note,
                          s.started_at, s.completed_at
                   from public.lpg_maintenance_sessions s
                   join public.devices d on d.id = s.device_id
                   where s.organization_id = %s
                     and s.branch_id = any(%s)
                     and s.status in ('active', 'completed')
                   order by coalesce(s.completed_at, s.started_at) desc, s.id desc
                   limit %s""",
                (organization_id, target_branch_ids, limit),
            ).fetchall()
            lpg_maint_events, covered_active_lpg_maint = _build_lpg_maintenance_session_events(
                lpg_maint_rows, branch_names, checked_at_iso
            )
            events.extend(lpg_maint_events)

        incident_rows = conn.execute(
            """select id, branch_id, source_id, asset_name, domain, condition_key,
                      severity, edge_condition_state, workflow_state, fault_code,
                      summary, opened_at, last_sample_at
               from public.incidents
               where organization_id = %s
                 and branch_id = any(%s)
                 and domain = any(%s)
               order by opened_at desc, id desc
               limit %s""",
            (organization_id, target_branch_ids, allowed_categories, limit),
        ).fetchall()
        incident_events = _build_incident_events(incident_rows, branch_names, checked_at_iso)
        covered_incident_ids = {
            ev["incident_id"] for ev in incident_events if ev.get("incident_id")
        }
        events.extend(incident_events)
        for ev in live_events:
            inc_id = ev.get("incident_id")
            ev_kind = ev.get("kind")
            ev_key = (ev.get("branch_id") or "", ev.get("source_id") or "")
            if (
                inc_id
                and inc_id in covered_incident_ids
                and ev_kind not in (
                    "machine_maintenance",
                    "lpg_maintenance",
                    "lpg_gas_critical",
                    "lpg_gas_warning",
                )
            ):
                continue
            if ev_kind == "machine_maintenance" and ev_key in covered_active_machine_maint:
                continue
            if ev_kind == "lpg_maintenance" and ev_key in covered_active_lpg_maint:
                continue
            events.append(ev)

    for b_id, rolled_entries in rolled_schedules:
        persist_rolled_schedules(organization_id, b_id, rolled_entries)

    events.sort(
        key=lambda item: (item.get("occurred_at") or "", 1 if item.get("active") else 0),
        reverse=True,
    )

    return {
        "checked_at": checked_at_iso,
        "organization_id": str(organization_id),
        "role": role,
        "branches": branches,
        "devices": devices,
        "events": events[:limit],
        "last_read_at": saved_last_read_at,
        "read_event_markers": saved_read_markers,
    }


@router.post("/notifications/read")
def mark_notifications_read(body: MarkNotificationsReadRequest, user=Depends(_user)):
    now = datetime.now(timezone.utc)
    requested_dt = _utc_dt(body.last_read_at)
    if requested_dt is None:
        target_dt = now
    else:
        max_allowed = now + timedelta(seconds=5)
        target_dt = requested_dt if requested_dt <= max_allowed else now
    clean_markers = _sanitize_read_markers(body.read_event_markers)

    with _database() as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active":
            raise HTTPException(403, "An active membership is required")
        role = member["role"]
        if role not in PERMITTED_ROLES:
            raise HTTPException(403, f"Action not permitted for role {role}")

        row = conn.execute(
            """insert into public.user_notification_states
               (user_id, last_read_at, read_event_markers, updated_at)
               values (%s, %s, %s, now())
               on conflict (user_id) do update set
                   last_read_at = greatest(
                       coalesce(public.user_notification_states.last_read_at, '-infinity'::timestamptz),
                       excluded.last_read_at
                   ),
                   read_event_markers = excluded.read_event_markers,
                   updated_at = now()
               returning last_read_at, read_event_markers""",
            (user["id"], target_dt, Jsonb(clean_markers)),
        ).fetchone()

    saved_dt = _utc_iso(_utc_dt(row.get("last_read_at"))) if isinstance(row, dict) else _utc_iso(target_dt)
    saved_markers = (
        _sanitize_read_markers(row.get("read_event_markers"))
        if isinstance(row, dict)
        else clean_markers
    )
    return {
        "ok": True,
        "last_read_at": saved_dt,
        "read_event_markers": saved_markers,
    }
