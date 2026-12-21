"""Protected cloud LPG & safety telemetry and gateway-confirmed service endpoints."""

from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
import re
import threading
import time
from typing import Any, Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, model_validator

from branches import _membership
from edge import _gateway
from onboarding import _database, _user

router = APIRouter()

FRESH_WINDOW_SECONDS = 30
STALE_WINDOW_SECONDS = 90
LPG_COMMAND_TTL_SECONDS = 45
DEFAULT_STABILITY_TOLERANCE_KG = 0.25
_ALERT_SETTINGS_CACHE_TTL_SECONDS = 60.0
_ALERT_SETTINGS_CACHE_LOCK = threading.Lock()
_ALERT_SETTINGS_CACHE: dict[str, tuple[float, dict[str, Any], str]] = {}
_LPG_EXPIRY_SWEEP_INTERVAL_SECONDS = 60.0
_LPG_EXPIRY_SWEEP_LOCK = threading.Lock()
_LAST_LPG_EXPIRY_SWEEP: dict[str, float] = {}


def _alert_settings_digest(settings: dict[str, Any]) -> str:
    payload = {
        "gas_warn_ppm": settings["gas_warn_ppm"],
        "gas_crit_ppm": settings["gas_crit_ppm"],
        "low_lpg_warn_kg": settings["low_lpg_warn_kg"],
        "low_lpg_crit_kg": settings["low_lpg_crit_kg"],
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()[:16]


def invalidate_branch_lpg_alert_settings_cache(branch_id: UUID | str | None = None) -> None:
    with _ALERT_SETTINGS_CACHE_LOCK:
        if branch_id is None:
            _ALERT_SETTINGS_CACHE.clear()
        else:
            _ALERT_SETTINGS_CACHE.pop(str(branch_id), None)


def get_cached_branch_lpg_alert_settings(
    conn,
    branch_id: UUID | None,
    organization_id: UUID | None = None,
) -> tuple[dict[str, Any], str]:
    if branch_id is None:
        defaults = _serialize_branch_alert_settings(None)
        return defaults, _alert_settings_digest(defaults)
    cache_key = str(branch_id)
    now_m = time.monotonic()
    with _ALERT_SETTINGS_CACHE_LOCK:
        cached = _ALERT_SETTINGS_CACHE.get(cache_key)
        if cached and (now_m - cached[0]) < _ALERT_SETTINGS_CACHE_TTL_SECONDS:
            return cached[1], cached[2]
    if organization_id is not None:
        branch_row = conn.execute(
            """select lpg_alert_settings
               from public.branches
               where id = %s and organization_id = %s""",
            (branch_id, organization_id),
        ).fetchone()
    else:
        branch_row = conn.execute(
            """select lpg_alert_settings
               from public.branches
               where id = %s""",
            (branch_id,),
        ).fetchone()
    serialized = _serialize_branch_alert_settings(
        branch_row.get("lpg_alert_settings") if isinstance(branch_row, dict) else None
    )
    digest = _alert_settings_digest(serialized)
    with _ALERT_SETTINGS_CACHE_LOCK:
        if len(_ALERT_SETTINGS_CACHE) > 256:
            _ALERT_SETTINGS_CACHE.clear()
        _ALERT_SETTINGS_CACHE[cache_key] = (now_m, serialized, digest)
    return serialized, digest


def maybe_expire_lpg_commands(conn, gateway_id: UUID) -> None:
    gw_key = str(gateway_id)
    now_m = time.monotonic()
    with _LPG_EXPIRY_SWEEP_LOCK:
        last_m = _LAST_LPG_EXPIRY_SWEEP.get(gw_key)
        if last_m is not None and (now_m - last_m) < _LPG_EXPIRY_SWEEP_INTERVAL_SECONDS:
            return
        _LAST_LPG_EXPIRY_SWEEP[gw_key] = now_m
    conn.execute(
        """update public.lpg_commands
           set status='expired',
               reason=coalesce(reason, 'Timed out awaiting gateway confirmation'),
               result_at=coalesce(result_at, now())
           where gateway_id=%s
             and status in ('queued', 'dispatched')
             and expires_at <= now()""",
        (gateway_id,),
    )
MYT_ZONE = ZoneInfo("Asia/Kuala_Lumpur")
LpgStatsPeriod = Literal["day", "week", "biweek", "month", "all"]
SOURCE_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
TELEMETRY_KEYS = (
    "lpg_weight_kg",
    "gross_weight_kg",
    "lpg_percent",
    "mq6_raw_adc",
    "voltage",
    "estimated_ppm",
    "temperature",
    "humidity",
)


def _utc_dt(value: Any) -> datetime | None:
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _utc_iso(value: datetime | None) -> str | None:
    normalized = _utc_dt(value)
    if normalized is None:
        return None
    return normalized.isoformat().replace("+00:00", "Z")


def _finite_number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


def _validate_source_id(source_id: str) -> str:
    if not SOURCE_ID_PATTERN.fullmatch(source_id or ""):
        raise HTTPException(422, "Invalid LPG node identity")
    return source_id


def _clean_label(value: str | None, fallback: str) -> str:
    if isinstance(value, str):
        cleaned = " ".join(value.strip().split())
        if cleaned:
            return cleaned[:80]
    return fallback[:80]


def _authorize_lpg_access(conn, user_id: UUID, branch_id: UUID, allowed_roles: tuple[str, ...]):
    member = _membership(conn, user_id)
    if member["state"] != "active":
        raise HTTPException(403, "An active membership is required")
    role = member["role"]
    if role == "machine_maintenance":
        raise HTTPException(403, "Machine maintenance specialists cannot access LPG fuel and safety")
    if role not in allowed_roles:
        raise HTTPException(403, f"Action not permitted for role {role}")
    organization = member["organization_id"]
    branch = conn.execute(
        "select id, name, organization_id, lpg_alert_settings from public.branches where id=%s and organization_id=%s",
        (branch_id, organization),
    ).fetchone()
    if not branch:
        raise HTTPException(404, "Branch not found")
    if role != "owner":
        assignment = conn.execute(
            "select 1 from public.branch_assignments where branch_id=%s and user_id=%s and organization_id=%s",
            (branch_id, user_id, organization),
        ).fetchone()
        if not assignment:
            raise HTTPException(403, "You are not assigned to this branch")
    return member, branch


def _actor_label(conn, user_id: UUID | str, override_label: str | None = None) -> str:
    if isinstance(override_label, str) and override_label.strip():
        return _clean_label(override_label, "Operator")
    row = conn.execute(
        "select full_name from public.profiles where user_id=%s",
        (user_id,),
    ).fetchone()
    if row and isinstance(row.get("full_name"), str) and row["full_name"].strip():
        return _clean_label(row["full_name"], "Operator")
    return "Operator"


def _project_safety_observation(row: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    if not row.get("record_id"):
        return None

    payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
    quality = row.get("quality") if isinstance(row.get("quality"), dict) else {}
    source_time_quality = str(quality.get("source_time_quality") or "unknown")

    receipt = _utc_dt(row.get("gateway_receipt_at"))
    source = _utc_dt(row.get("source_recorded_at"))
    cloud_received = _utc_dt(row.get("cloud_received_at"))

    trusted_source_time = source_time_quality in ("device_reported", "assumed_utc")
    if trusted_source_time and source is not None and receipt is not None and source <= receipt + timedelta(seconds=60):
        sample_at = min(source, receipt)
    else:
        sample_at = receipt if receipt is not None else source

    age = max(0.0, (now - sample_at).total_seconds()) if sample_at is not None else None
    if age is None:
        freshness = "unknown"
    elif age > STALE_WINDOW_SECONDS:
        freshness = "offline"
    elif age > FRESH_WINDOW_SECONDS:
        freshness = "stale"
    else:
        freshness = "fresh"

    values = {key: _finite_number(payload.get(key)) for key in TELEMETRY_KEYS}
    gross_val = values.get("gross_weight_kg")
    if gross_val is not None and gross_val < -0.20 and quality.get("maintenance_mode") is not True:
        quality = dict(quality)
        quality["weight_valid"] = False
        quality["scale_fault"] = True
        quality.setdefault("scale_fault_reason", "negative_weight")

    for field, flag in (
        ("lpg_weight_kg", "weight_valid"),
        ("gross_weight_kg", "weight_valid"),
        ("lpg_percent", "weight_valid"),
        ("temperature", "temperature_valid"),
        ("humidity", "humidity_valid"),
    ):
        if quality.get(flag) is False:
            values[field] = None

    if values["lpg_percent"] is not None and not 0.0 <= values["lpg_percent"] <= 100.0:
        values["lpg_percent"] = None
    if values["humidity"] is not None and not 0.0 <= values["humidity"] <= 100.0:
        values["humidity"] = None
    if quality.get("ppm_calibrated") is False or quality.get("gas_condition") in (
        "unconfigured",
        "out_of_range",
        "unavailable",
    ):
        values["estimated_ppm"] = None
    if values.get("estimated_ppm") is not None and values["estimated_ppm"] < 0.0:
        values["estimated_ppm"] = None

    return {
        "record_id": str(row["record_id"]),
        "source_id": row["source_id"],
        "sample_at": _utc_iso(sample_at),
        "received_at": _utc_iso(receipt),
        "cloud_received_at": _utc_iso(cloud_received),
        "source_time_quality": source_time_quality,
        "freshness": freshness,
        "source_kind": row.get("source_kind") or "unknown",
        "sync_state": "synced",
        "quality": quality,
        "values": values,
    }


def _gas_interpretation_from_observation(
    obs: dict[str, Any] | None,
    lpg_config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    if obs is None:
        return {
            "ppm_calibrated": False,
            "gas_condition": "uncalibrated",
            "estimated_ppm": None,
        }
    quality = obs.get("quality") if isinstance(obs.get("quality"), dict) else {}
    raw_cond = quality.get("gas_condition")
    ppm_calibrated = quality.get("ppm_calibrated") is True
    if not ppm_calibrated:
        cond = raw_cond if raw_cond in ("out_of_range", "unavailable") else "uncalibrated"
        return {
            "ppm_calibrated": False,
            "gas_condition": cond,
            "estimated_ppm": None,
        }
    allowed = ("normal", "warning", "critical", "out_of_range", "unavailable")
    cond = raw_cond if raw_cond in allowed else "unavailable"
    est_ppm = obs.get("values", {}).get("estimated_ppm") if obs.get("freshness") == "fresh" else None
    warn_ppm = _finite_number(lpg_config.get("gas_warn_ppm")) if isinstance(lpg_config, dict) else None
    crit_ppm = _finite_number(lpg_config.get("gas_crit_ppm")) if isinstance(lpg_config, dict) else None
    if (
        isinstance(est_ppm, (int, float))
        and math.isfinite(est_ppm)
        and warn_ppm is not None
        and crit_ppm is not None
        and crit_ppm > warn_ppm
        and cond in ("normal", "warning", "critical")
    ):
        if float(est_ppm) >= crit_ppm:
            cond = "critical"
        elif float(est_ppm) >= warn_ppm:
            cond = "warning"
        else:
            cond = "normal"
    return {
        "ppm_calibrated": True,
        "gas_condition": cond,
        "estimated_ppm": est_ppm,
    }


def _resolve_low_lpg_band(
    values: dict[str, Any] | None,
    lpg_config: dict[str, Any] | None = None,
) -> Literal["critical", "low", "normal"] | None:
    vals = values if isinstance(values, dict) else {}
    cfg = lpg_config if isinstance(lpg_config, dict) else {}
    weight_kg = _finite_number(vals.get("lpg_weight_kg"))
    pct = _finite_number(vals.get("lpg_percent"))
    warn_kg = _finite_number(cfg.get("low_lpg_warn_kg"))
    crit_kg = _finite_number(cfg.get("low_lpg_crit_kg"))

    if warn_kg is not None or crit_kg is not None:
        if weight_kg is None:
            return None
        if crit_kg is not None and weight_kg <= crit_kg:
            return "critical"
        if warn_kg is not None and weight_kg <= warn_kg:
            return "low"
        return "normal"

    if pct is None:
        return None
    if pct < 5.0:
        return "critical"
    if pct < 15.0:
        return "low"
    return "normal"


def _serialize_branch_alert_settings(raw: Any) -> dict[str, Any]:
    cfg = raw if isinstance(raw, dict) else {}
    warn_ppm = _finite_number(cfg.get("gas_warn_ppm"))
    crit_ppm = _finite_number(cfg.get("gas_crit_ppm"))
    resolved_warn_ppm = round(warn_ppm, 1) if warn_ppm is not None and warn_ppm > 0 else 20.0
    resolved_crit_ppm = (
        round(crit_ppm, 1)
        if crit_ppm is not None and crit_ppm > resolved_warn_ppm
        else max(80.0, round(resolved_warn_ppm * 2.0, 1))
    )
    low_warn_kg = _finite_number(cfg.get("low_lpg_warn_kg"))
    low_crit_kg = _finite_number(cfg.get("low_lpg_crit_kg"))
    resolved_low_warn_kg = round(low_warn_kg, 2) if low_warn_kg is not None and low_warn_kg > 0 else None
    resolved_low_crit_kg = (
        round(low_crit_kg, 2)
        if low_crit_kg is not None and low_crit_kg >= 0
        else None
    )
    if (
        resolved_low_warn_kg is not None
        and resolved_low_crit_kg is not None
        and resolved_low_crit_kg >= resolved_low_warn_kg
    ):
        resolved_low_crit_kg = None
    updated_by = cfg.get("updated_by")
    updated_at = cfg.get("updated_at")
    return {
        "gas_warn_ppm": resolved_warn_ppm,
        "gas_crit_ppm": resolved_crit_ppm,
        "low_lpg_warn_kg": resolved_low_warn_kg,
        "low_lpg_crit_kg": resolved_low_crit_kg,
        "updated_by": str(updated_by).strip()[:80] if isinstance(updated_by, str) and updated_by.strip() else None,
        "updated_at": str(updated_at) if isinstance(updated_at, str) and updated_at.strip() else None,
    }


def _serialize_lpg_config(row: dict[str, Any], branch_alert_settings: dict[str, Any] | None = None) -> dict[str, Any]:
    rated_cap = _finite_number(row.get("cfg_rated_capacity_kg"))
    if rated_cap is None:
        rated_cap = _finite_number(row.get("capacity_kg"))
    alerts = _serialize_branch_alert_settings(
        branch_alert_settings
        if isinstance(branch_alert_settings, dict)
        else (
            row.get("branch_lpg_alert_settings")
            if isinstance(row.get("branch_lpg_alert_settings"), dict)
            else row
        )
    )
    return {
        "mq6_vcc_v": _finite_number(row.get("mq6_vcc_v")) or 5.0,
        "mq6_rl_kohm": _finite_number(row.get("mq6_rl_kohm")) or 20.0,
        "mq6_divider_ratio": _finite_number(row.get("mq6_divider_ratio")) or 1.0,
        "mq6_ro_kohm": _finite_number(row.get("mq6_ro_kohm")),
        "mq6_baseline_v": _finite_number(row.get("mq6_baseline_v")),
        "gas_warn_ppm": alerts["gas_warn_ppm"],
        "gas_crit_ppm": alerts["gas_crit_ppm"],
        "low_lpg_warn_kg": alerts["low_lpg_warn_kg"],
        "low_lpg_crit_kg": alerts["low_lpg_crit_kg"],
        "cylinder_tare_kg": _finite_number(row.get("cylinder_tare_kg")),
        "rated_capacity_kg": rated_cap,
        "stability_tolerance_kg": _finite_number(row.get("stability_tolerance_kg")) or DEFAULT_STABILITY_TOLERANCE_KG,
        "buzzer_enabled": True if row.get("buzzer_enabled") is None else bool(row.get("buzzer_enabled")),
        "buzzer_match_branch": True if row.get("buzzer_match_branch") is None else bool(row.get("buzzer_match_branch")),
        "buzzer_warn_ppm": _finite_number(row.get("buzzer_warn_ppm")),
        "buzzer_crit_ppm": _finite_number(row.get("buzzer_crit_ppm")),
        "buzzer_warn_v": _finite_number(row.get("buzzer_warn_v")),
        "buzzer_alarm_v": _finite_number(row.get("buzzer_alarm_v")),
    }


def _extract_buzzer_status(obs: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(obs, dict):
        return None
    quality = obs.get("quality")
    raw = quality.get("buzzer") if isinstance(quality, dict) else None
    if not isinstance(raw, dict):
        return None
    state_raw = str(raw.get("state") or "off").strip().lower()
    state = state_raw if state_raw in ("off", "warning", "alarm", "test", "test_alarm") else "off"
    return {
        "enabled": bool(raw.get("enabled", True)),
        "warn_v": _finite_number(raw.get("warn_v")),
        "alarm_v": _finite_number(raw.get("alarm_v")),
        "state": state,
    }


def _evaluate_swap_stability_from_observations(
    observation_rows: list[dict[str, Any]],
    tolerance_kg: float = DEFAULT_STABILITY_TOLERANCE_KG,
    now: datetime | None = None,
    max_age_seconds: int = 30,
    required_count: int = 3,
) -> dict[str, Any]:
    ref_now = _utc_dt(now) or datetime.now(timezone.utc)
    valid_samples: list[dict[str, Any]] = []

    for row in observation_rows:
        if not isinstance(row, dict):
            continue
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        quality = row.get("quality") if isinstance(row.get("quality"), dict) else {}
        if quality.get("weight_valid") is False:
            break
        gross = _finite_number(payload.get("gross_weight_kg"))
        receipt = _utc_dt(row.get("gateway_receipt_at"))
        source = _utc_dt(row.get("source_recorded_at"))
        time_quality = str(quality.get("source_time_quality") or "unknown")
        if time_quality in ("device_reported", "assumed_utc") and source is not None and receipt is not None and source <= receipt + timedelta(seconds=60):
            sample_at = min(source, receipt)
        else:
            sample_at = receipt if receipt is not None else source

        if gross is None or gross < 0 or sample_at is None:
            break
        if (ref_now - sample_at).total_seconds() > max_age_seconds:
            break

        valid_samples.append({
            "gross_weight_kg": round(gross, 3),
            "sample_at": _utc_iso(sample_at),
        })
        if len(valid_samples) >= required_count:
            break

    if len(valid_samples) < required_count:
        return {
            "stable": False,
            "reason": f"Need {required_count} consecutive recent valid scale readings (have {len(valid_samples)})",
            "sample_count": len(valid_samples),
            "required_count": required_count,
            "spread_kg": None,
            "mean_gross_kg": None,
            "samples": valid_samples,
        }

    weights = [s["gross_weight_kg"] for s in valid_samples]
    spread_kg = round(max(weights) - min(weights), 3)
    mean_gross_kg = round(sum(weights) / len(weights), 2)
    stable = spread_kg <= tolerance_kg
    return {
        "stable": stable,
        "reason": (
            f"Scale stabilized across {required_count} readings (spread {spread_kg:.2f} kg)"
            if stable
            else f"Scale readings still fluctuating (spread {spread_kg:.2f} kg > {tolerance_kg:.2f} kg limit)"
        ),
        "sample_count": len(valid_samples),
        "required_count": required_count,
        "spread_kg": spread_kg,
        "mean_gross_kg": mean_gross_kg,
        "samples": valid_samples,
    }


def load_branch_safety_nodes(
    conn,
    organization_id: UUID,
    branch_id: UUID,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    current_time = _utc_dt(now) or datetime.now(timezone.utc)
    rows = conn.execute(
        """select d.id, d.source_id, d.source_kind, d.label, d.capacity_kg, d.status,
                  o.record_id, o.gateway_receipt_at, o.source_recorded_at,
                  o.cloud_received_at, o.payload, o.quality,
                  b.lpg_alert_settings as branch_lpg_alert_settings,
                  cfg.mq6_vcc_v, cfg.mq6_rl_kohm, cfg.mq6_divider_ratio,
                  cfg.mq6_ro_kohm, cfg.mq6_baseline_v, cfg.gas_warn_ppm, cfg.gas_crit_ppm,
                  cfg.cylinder_tare_kg, cfg.rated_capacity_kg as cfg_rated_capacity_kg,
                  cfg.stability_tolerance_kg,
                  cfg.buzzer_enabled, cfg.buzzer_match_branch,
                  cfg.buzzer_warn_ppm, cfg.buzzer_crit_ppm,
                  cfg.buzzer_warn_v, cfg.buzzer_alarm_v,
                  ms.session_id as maintenance_session_id,
                  ms.session_kind as maintenance_session_kind,
                  ms.incident_id as maintenance_incident_id,
                  ms.started_by_label as maintenance_started_by,
                  ms.service_note as maintenance_service_note,
                  ms.started_at as maintenance_started_at,
                  lc.command_id as pending_command_id,
                  lc.action as pending_command_action,
                  lc.status as pending_command_status,
                  lc.issued_at as pending_command_issued_at,
                  coalesce(inc_cnt.active_count, 0) as active_incidents_count
           from public.devices d
           join public.branches b on b.id = d.branch_id and b.organization_id = d.organization_id
           left join public.lpg_latest o on o.device_id = d.id
           left join public.lpg_node_config cfg on cfg.device_id = d.id
           left join lateral (
               select id as session_id, session_kind, incident_id, started_by_label, service_note, started_at
               from public.lpg_maintenance_sessions ms
               where ms.device_id = d.id
                 and ms.status = 'active'
               order by ms.started_at desc
               limit 1
           ) ms on true
           left join lateral (
               select id as command_id, action, status, issued_at
               from public.lpg_commands lc
               where lc.device_id = d.id
                 and lc.status in ('queued', 'dispatched')
                 and lc.action <> 'update_alert_settings'
                 and lc.expires_at > now()
               order by lc.issued_at desc
               limit 1
           ) lc on true
           left join lateral (
               select count(*)::int as active_count
               from public.incidents ic
               where ic.device_id = d.id
                 and ic.domain = 'lpg'
                 and (ic.edge_condition_state = 'active' or ic.workflow_state <> 'resolved')
           ) inc_cnt on true
           where d.branch_id=%s
             and d.organization_id=%s
             and d.status in ('active', 'maintenance')
             and d.device_type='lpg_edge_node'
           order by d.label, d.source_id, d.id""",
        (branch_id, organization_id),
    ).fetchall()

    devices: list[dict[str, Any]] = []
    for row in rows:
        obs = _project_safety_observation(row, current_time)
        quality = (obs or {}).get("quality") or {}
        device_status = str(row.get("status") or "active").strip().lower()
        has_active_session = row.get("maintenance_session_id") is not None
        is_maint = (
            has_active_session
            or device_status == "maintenance"
            or bool(obs and obs["freshness"] in ("fresh", "stale") and quality.get("maintenance_mode") is True)
        )
        maint_session = (
            {
                "session_id": str(row["maintenance_session_id"]),
                "session_kind": row.get("maintenance_session_kind") or "tank_swap",
                "incident_id": str(row["maintenance_incident_id"]) if row.get("maintenance_incident_id") else None,
                "started_by": row.get("maintenance_started_by") or "Local staff",
                "service_note": row.get("maintenance_service_note") or "",
                "started_at": _utc_iso(row.get("maintenance_started_at")),
            }
            if has_active_session
            else None
        )
        obs_values = (obs or {}).get("values") or {}
        lpg_cfg = _serialize_lpg_config(row)
        is_fresh_obs = bool(obs and obs.get("freshness") == "fresh")
        low_band = (
            _resolve_low_lpg_band(obs_values, lpg_cfg)
            if (not is_maint and is_fresh_obs)
            else None
        )
        is_low_fuel = low_band in ("low", "critical")
        if is_maint:
            operating_mode = "maintenance"
        elif is_low_fuel:
            operating_mode = "low"
        elif is_fresh_obs:
            operating_mode = "online"
        elif obs and obs.get("freshness") == "stale":
            operating_mode = "stale"
        else:
            operating_mode = "offline"
        pending_command = (
            {
                "command_id": str(row["pending_command_id"]),
                "action": row["pending_command_action"],
                "status": row["pending_command_status"],
                "issued_at": _utc_iso(row.get("pending_command_issued_at")),
            }
            if row.get("pending_command_id") is not None
            else None
        )
        devices.append({
            "id": str(row["id"]),
            "source_id": row["source_id"],
            "type": "lpg_edge_node",
            "source_kind": row.get("source_kind") or "unknown",
            "label": row["label"],
            "capacity_kg": float(row["capacity_kg"]) if row.get("capacity_kg") is not None else None,
            "status": device_status,
            "operating_mode": operating_mode,
            "low_fuel_reminder": is_low_fuel,
            "maintenance_mode": is_maint,
            "maintenance_session": maint_session,
            "lpg_config": lpg_cfg,
            "buzzer_status": _extract_buzzer_status(obs),
            "pending_command": pending_command,
            "gas_interpretation": _gas_interpretation_from_observation(
                obs,
                row.get("branch_lpg_alert_settings")
                if isinstance(row.get("branch_lpg_alert_settings"), dict)
                else {
                    "gas_warn_ppm": row.get("gas_warn_ppm"),
                    "gas_crit_ppm": row.get("gas_crit_ppm"),
                },
            ),
            "active_incidents_count": int(row.get("active_incidents_count") or 0),
            "observation": obs,
        })
    return devices


def summarize_safety_nodes(devices: list[dict[str, Any]]) -> dict[str, int]:
    fresh_nodes = 0
    stale_nodes = 0
    offline_nodes = 0
    uninitialized_nodes = 0
    for dev in devices:
        obs = dev.get("observation")
        if obs is None:
            uninitialized_nodes += 1
        elif obs["freshness"] == "fresh":
            fresh_nodes += 1
        elif obs["freshness"] == "stale":
            stale_nodes += 1
        else:
            offline_nodes += 1
    return {
        "total_nodes": len(devices),
        "fresh_nodes": fresh_nodes,
        "stale_nodes": stale_nodes,
        "offline_nodes": offline_nodes,
        "uninitialized_nodes": uninitialized_nodes,
    }


def summarize_branch_lpg_overview(devices: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute Branch Overview LPG projection from approved lpg_edge_node telemetry."""
    counts = summarize_safety_nodes(devices)
    fresh_percents: list[float] = []
    fresh_bands: list[str] = []
    for dev in devices:
        obs = dev.get("observation")
        if obs and obs["freshness"] == "fresh":
            values = obs.get("values") or {}
            pct = values.get("lpg_percent")
            if isinstance(pct, (int, float)) and math.isfinite(pct):
                fresh_percents.append(float(pct))
            band = _resolve_low_lpg_band(values, dev.get("lpg_config"))
            if band is not None:
                fresh_bands.append(band)

    avg_pct = round(sum(fresh_percents) / len(fresh_percents), 1) if fresh_percents else None

    if counts["total_nodes"] == 0:
        manifold_status = "UNINITIALIZED"
        status_label = "No approved LPG nodes"
    elif counts["fresh_nodes"] == 0:
        manifold_status = "UNKNOWN"
        status_label = "Awaiting fresh gateway telemetry"
    elif "critical" in fresh_bands or (not fresh_bands and avg_pct is not None and avg_pct < 5.0):
        manifold_status = "CRITICAL"
        status_label = "Critical Depletion"
    elif "low" in fresh_bands or (not fresh_bands and avg_pct is not None and avg_pct < 15.0):
        manifold_status = "WARNING"
        status_label = "Low Gas Warning"
    else:
        manifold_status = "HEALTHY"
        status_label = "Healthy"

    return {
        "total_cylinders": counts["total_nodes"],
        "active_cylinders": counts["fresh_nodes"],
        "manifold_status": manifold_status,
        "fuel_level_percent": avg_pct,
        "status": status_label,
    }


class LpgStartSwapRequest(BaseModel):
    request_id: UUID
    started_by: str | None = Field(default=None, max_length=80)
    service_note: str | None = Field(default=None, max_length=240)


class LpgStartServiceMaintenanceRequest(BaseModel):
    request_id: UUID
    started_by: str | None = Field(default=None, max_length=80)
    service_note: str | None = Field(default=None, max_length=240)
    session_kind: Literal["tank_swap", "maintenance", "incident_inspection"] = "maintenance"
    incident_id: UUID | None = None


class LpgCompleteServiceMaintenanceRequest(BaseModel):
    request_id: UUID
    completed_by: str | None = Field(default=None, max_length=80)
    service_note: str | None = Field(default=None, max_length=240)


class LpgCompleteSwapRequest(BaseModel):
    request_id: UUID
    completed_by: str | None = Field(default=None, max_length=80)
    tare_kg: float | None = Field(default=None, ge=0.5, le=200.0)
    rated_capacity_kg: float | None = Field(default=None, ge=1.0, le=500.0)


class LpgTareWeightRequest(BaseModel):
    request_id: UUID
    tare_kg: float = Field(..., ge=0.0, le=200.0)
    rated_capacity_kg: float = Field(..., ge=0.1, le=500.0)
    updated_by: str | None = Field(default=None, max_length=80)


class LpgZeroEmptyScaleRequest(BaseModel):
    request_id: UUID
    updated_by: str | None = Field(default=None, max_length=80)


class LpgGasBaselineRequest(BaseModel):
    request_id: UUID
    reset: bool = False
    save_settings_only: bool = False
    updated_by: str | None = Field(default=None, max_length=80)
    rl_kohm: float | None = Field(default=None, ge=0.1, le=200.0)
    divider_ratio: float | None = Field(default=None, ge=0.1, le=10.0)
    vcc_v: float | None = Field(default=None, ge=2.5, le=12.0)
    gas_warn_ppm: float | None = Field(default=None, ge=10.0, le=10000.0)
    gas_crit_ppm: float | None = Field(default=None, ge=20.0, le=20000.0)

    @model_validator(mode="after")
    def validate_thresholds(self):
        if self.reset:
            self.save_settings_only = False
        if (
            self.gas_warn_ppm is not None
            and self.gas_crit_ppm is not None
            and self.gas_crit_ppm <= self.gas_warn_ppm
        ):
            raise ValueError("Critical ppm threshold must exceed warning threshold")
        return self


class LpgAlertSettingsRequest(BaseModel):
    gas_warn_ppm: float = Field(..., gt=0.0, le=100000.0)
    gas_crit_ppm: float = Field(..., gt=0.0, le=100000.0)
    low_lpg_warn_kg: float = Field(..., gt=0.0, le=10000.0)
    low_lpg_crit_kg: float = Field(..., ge=0.0, le=10000.0)
    updated_by: str | None = Field(default=None, max_length=80)

    @model_validator(mode="after")
    def validate_thresholds(self):
        if self.gas_crit_ppm <= self.gas_warn_ppm:
            raise ValueError("Critical ppm threshold must exceed warning threshold")
        if self.low_lpg_crit_kg >= self.low_lpg_warn_kg:
            raise ValueError("Critical LPG weight threshold must be below warning weight threshold")
        return self


class LpgBuzzerSettingsRequest(BaseModel):
    request_id: UUID
    enabled: bool = True
    match_branch: bool = True
    warn_ppm: float | None = Field(default=None, gt=0.0, le=10000.0)
    crit_ppm: float | None = Field(default=None, gt=0.0, le=20000.0)
    updated_by: str | None = Field(default=None, max_length=80)

    @model_validator(mode="after")
    def validate_buzzer_thresholds(self):
        if not self.match_branch:
            if self.warn_ppm is None or self.crit_ppm is None:
                raise ValueError("Enter both warning and critical PPM thresholds when not matching branch settings")
            if self.crit_ppm <= self.warn_ppm:
                raise ValueError("Critical buzzer threshold must exceed warning threshold")
        return self


class LpgBuzzerTestRequest(BaseModel):
    request_id: UUID
    mode: Literal["chirp", "warning", "alarm", "stop"] = "chirp"
    duration_ms: int = Field(default=2000, ge=500, le=5000)


class EdgeLpgCommandResult(BaseModel):
    command_id: UUID
    status: Literal["succeeded", "failed", "expired", "unknown"]
    reason: str | None = Field(default=None, max_length=240)
    result_payload: dict[str, Any] = Field(default_factory=dict)


class EdgeLpgNodeConfigSync(BaseModel):
    source_id: str = Field(min_length=1, max_length=100)
    mq6_vcc_v: float = Field(default=5.0, ge=2.5, le=12.0)
    mq6_rl_kohm: float = Field(default=20.0, ge=0.1, le=200.0)
    mq6_divider_ratio: float = Field(default=1.0, ge=0.1, le=10.0)
    mq6_ro_kohm: float | None = None
    mq6_baseline_v: float | None = None
    gas_warn_ppm: float = Field(default=20.0, ge=10.0, le=10000.0)
    gas_crit_ppm: float = Field(default=80.0, ge=20.0, le=20000.0)
    low_lpg_warn_kg: float | None = Field(default=None, ge=0.1, le=500.0)
    low_lpg_crit_kg: float | None = Field(default=None, ge=0.0, le=500.0)
    cylinder_tare_kg: float | None = None
    rated_capacity_kg: float | None = None
    stability_tolerance_kg: float = Field(default=0.25, gt=0.0, le=10.0)
    buzzer_enabled: bool | None = None
    buzzer_match_branch: bool | None = None
    buzzer_warn_ppm: float | None = Field(default=None, gt=0.0, le=10000.0)
    buzzer_crit_ppm: float | None = Field(default=None, gt=0.0, le=20000.0)
    buzzer_warn_v: float | None = Field(default=None, ge=0.0, le=3.30)
    buzzer_alarm_v: float | None = Field(default=None, ge=0.0, le=3.30)
    updated_by: str | None = Field(default=None, max_length=80)


class EdgeLpgSessionSync(BaseModel):
    session_id: UUID
    source_id: str = Field(min_length=1, max_length=100)
    status: Literal["active", "completed", "cancelled"]
    session_kind: Literal["tank_swap", "maintenance", "incident_inspection"] = "tank_swap"
    incident_id: UUID | None = None
    started_by: str = Field(default="Local staff", max_length=80)
    service_note: str | None = Field(default=None, max_length=240)
    started_at: datetime
    completed_at: datetime | None = None
    completed_by: str | None = Field(default=None, max_length=80)
    new_tare_kg: float | None = None
    new_capacity_kg: float | None = None
    verified_samples: list[dict[str, Any]] | None = None


class EdgeLpgStateSyncRequest(BaseModel):
    configs: list[EdgeLpgNodeConfigSync] = Field(default_factory=list, max_length=50)
    sessions: list[EdgeLpgSessionSync] = Field(default_factory=list, max_length=50)
    active_source_ids: list[str] | None = Field(default=None, max_length=50)


def _load_lpg_device_for_branch(
    conn,
    organization_id: UUID,
    branch_id: UUID,
    source_id: str,
    *,
    for_update: bool = False,
    require_active_gateway: bool | None = None,
) -> dict[str, Any]:
    lock_clause = " for update of d" if for_update else ""
    latest_cols = (
        ""
        if for_update
        else """, o.gateway_receipt_at as latest_gateway_receipt_at,
               o.source_recorded_at as latest_source_recorded_at,
               o.cloud_received_at as latest_cloud_received_at,
               o.payload as latest_payload,
               o.quality as latest_quality"""
    )
    latest_join = "" if for_update else " left join public.lpg_latest o on o.device_id = d.id"
    device = conn.execute(
        f"""select d.id, d.gateway_id, d.source_id, d.label, d.capacity_kg, d.status,
                   g.status as gateway_status{latest_cols}
            from public.devices d
            join public.gateways g on g.id = d.gateway_id{latest_join}
            where d.branch_id=%s
              and d.organization_id=%s
              and d.source_id=%s
              and d.device_type='lpg_edge_node'
              and d.status in ('active', 'maintenance'){lock_clause}""",
        (branch_id, organization_id, source_id),
    ).fetchone()
    if not device:
        raise HTTPException(404, "Approved LPG node not found")
    must_be_active = for_update if require_active_gateway is None else require_active_gateway
    if must_be_active and device.get("gateway_status") != "active":
        raise HTTPException(409, "Branch gateway is not active")
    return device


def _enqueue_lpg_command(
    conn,
    *,
    request_id: UUID,
    device: dict[str, Any],
    organization_id: UUID,
    branch_id: UUID,
    action: str,
    arguments: dict[str, Any],
    actor_user_id: UUID | str,
    actor_label: str,
) -> tuple[dict[str, Any], bool]:
    existing = conn.execute(
        """select action, arguments, status, actor_user_id, device_id, reason, result_payload
           from public.lpg_commands
           where id=%s""",
        (request_id,),
    ).fetchone()
    if existing:
        if (
            str(existing["actor_user_id"]) != str(actor_user_id)
            or str(existing["device_id"]) != str(device["id"])
            or existing["action"] != action
            or existing["arguments"] != arguments
        ):
            raise HTTPException(409, "Request ID is already used")
        return {
            "command_id": str(request_id),
            "status": existing["status"],
            "reason": existing.get("reason"),
            "result_payload": existing.get("result_payload") or {},
        }, False

    pending = conn.execute(
        """select id from public.lpg_commands
           where device_id=%s
             and status in ('queued', 'dispatched')
             and expires_at > now()
           limit 1""",
        (device["id"],),
    ).fetchone()
    if pending:
        raise HTTPException(409, "Another LPG service command is pending confirmation")

    expires_at = datetime.now(timezone.utc) + timedelta(seconds=LPG_COMMAND_TTL_SECONDS)
    conn.execute(
        """insert into public.lpg_commands
           (id, device_id, gateway_id, branch_id, organization_id, action,
            arguments, status, actor_user_id, actor_label, expires_at)
           values (%s, %s, %s, %s, %s, %s, %s, 'queued', %s, %s, %s)""",
        (
            request_id,
            device["id"],
            device["gateway_id"],
            branch_id,
            organization_id,
            action,
            Jsonb(arguments),
            actor_user_id,
            actor_label,
            expires_at,
        ),
    )
    return {
        "command_id": str(request_id),
        "status": "queued",
        "expires_at": _utc_iso(expires_at),
    }, True


@router.get("/branches/{branch_id}/lpg-safety")
@router.get("/branches/{branch_id}/lpg")
def get_branch_lpg_safety(branch_id: UUID, user=Depends(_user)):
    now = datetime.now(timezone.utc)
    with _database(read_only=True) as conn:
        member, branch = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        devices = load_branch_safety_nodes(conn, member["organization_id"], branch_id, now=now)
    return {
        "branch_id": str(branch_id),
        "checked_at": _utc_iso(now),
        "alert_settings": _serialize_branch_alert_settings(branch.get("lpg_alert_settings")),
        "devices": devices,
        "summary": summarize_safety_nodes(devices),
    }


@router.get("/branches/{branch_id}/lpg/{source_id}/maintenance-status")
def get_lpg_maintenance_status(branch_id: UUID, source_id: str, user=Depends(_user)):
    source_id = _validate_source_id(source_id)
    now = datetime.now(timezone.utc)
    with _database(read_only=True) as conn:
        member, branch = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id)
        cfg_row = conn.execute(
            """select mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio, mq6_ro_kohm, mq6_baseline_v,
                      gas_warn_ppm, gas_crit_ppm, cylinder_tare_kg,
                      rated_capacity_kg as cfg_rated_capacity_kg, stability_tolerance_kg
               from public.lpg_node_config
               where device_id=%s""",
            (device["id"],),
        ).fetchone()
        session_row = conn.execute(
            """select id, session_kind, incident_id, started_by_label, service_note, started_at
               from public.lpg_maintenance_sessions
               where device_id=%s and status='active'
               order by started_at desc
               limit 1""",
            (device["id"],),
        ).fetchone()
        presence_quality = device.get("latest_quality") if isinstance(device.get("latest_quality"), dict) else {}
        raw_recent = presence_quality.get("recent_samples")
        has_presence_snapshot = device.get("latest_gateway_receipt_at") is not None
        need_obs_fallback = not (has_presence_snapshot and isinstance(raw_recent, list) and len(raw_recent) > 0)
        obs_rows = (
            conn.execute(
                """select effective_at, gateway_receipt_at, source_recorded_at, payload, quality
                   from public.telemetry_observations
                   where organization_id=%s and branch_id=%s and device_id=%s
                   order by effective_at desc, id desc
                   limit 10""",
                (organization_id, branch_id, device["id"]),
            ).fetchall()
            if need_obs_fallback
            else []
        )

    lpg_config = _serialize_lpg_config(
        {**(cfg_row or {}), "capacity_kg": device.get("capacity_kg")},
        branch.get("lpg_alert_settings"),
    )
    stability_rows: list[dict[str, Any]] = []
    if isinstance(raw_recent, list) and raw_recent:
        for item in raw_recent:
            if not isinstance(item, dict):
                continue
            sample_at = _utc_dt(item.get("sample_at"))
            if sample_at is None:
                continue
            stability_rows.append({
                "gateway_receipt_at": sample_at,
                "source_recorded_at": sample_at,
                "payload": {"gross_weight_kg": item.get("gross_weight_kg")},
                "quality": {
                    "source_time_quality": "device_reported",
                    "weight_valid": item.get("weight_valid", True),
                },
            })
    stability = _evaluate_swap_stability_from_observations(
        stability_rows if stability_rows else obs_rows,
        tolerance_kg=lpg_config["stability_tolerance_kg"],
        now=now,
    )
    latest_row = (
        {
            "record_id": "presence",
            "source_id": source_id,
            "gateway_receipt_at": device.get("latest_gateway_receipt_at"),
            "source_recorded_at": device.get("latest_source_recorded_at"),
            "cloud_received_at": device.get("latest_cloud_received_at") or device.get("latest_gateway_receipt_at"),
            "payload": device.get("latest_payload") if isinstance(device.get("latest_payload"), dict) else {},
            "quality": presence_quality,
        }
        if has_presence_snapshot
        else ({**(obs_rows[0] or {}), "record_id": "preview", "source_id": source_id} if obs_rows else None)
    )
    latest_quality = (latest_row.get("quality") or {}) if latest_row and isinstance(latest_row.get("quality"), dict) else {}
    latest_obs = _project_safety_observation(latest_row, now) if latest_row else None
    telemetry_maint = bool(latest_obs and latest_obs["freshness"] in ("fresh", "stale") and latest_quality.get("maintenance_mode") is True)
    maintenance_mode = (
        session_row is not None
        or str(device.get("status") or "").lower() == "maintenance"
        or telemetry_maint
    )
    return {
        "source_id": source_id,
        "maintenance_mode": maintenance_mode,
        "session": (
            {
                "session_id": str(session_row["id"]),
                "session_kind": session_row.get("session_kind") or "tank_swap",
                "incident_id": str(session_row["incident_id"]) if session_row.get("incident_id") else None,
                "started_by": session_row.get("started_by_label") or "Local staff",
                "service_note": session_row.get("service_note") or "",
                "started_at": _utc_iso(session_row.get("started_at")),
            }
            if session_row
            else None
        ),
        "stability": stability,
        "lpg_config": lpg_config,
    }


@router.post("/branches/{branch_id}/lpg/{source_id}/maintenance/start", status_code=202)
def start_lpg_tank_swap(branch_id: UUID, source_id: str, body: LpgStartSwapRequest, user=Depends(_user)):
    source_id = _validate_source_id(source_id)
    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id, for_update=True)
        actor_label = _actor_label(conn, user["id"], body.started_by)
        service_note = " ".join((body.service_note or "").strip().split())[:240]
        args = {"started_by": actor_label, "service_note": service_note}

        # Check idempotency before active-session guard so safe retries work after completion.
        existing = conn.execute(
            "select id from public.lpg_commands where id=%s",
            (body.request_id,),
        ).fetchone()
        if not existing:
            active_session = conn.execute(
                """select id from public.lpg_maintenance_sessions
                   where device_id=%s and status='active' limit 1""",
                (device["id"],),
            ).fetchone()
            if active_session or str(device.get("status") or "").lower() == "maintenance":
                raise HTTPException(409, "Maintenance mode is already active for this cylinder")

        resp, _created = _enqueue_lpg_command(
            conn,
            request_id=body.request_id,
            device=device,
            organization_id=organization_id,
            branch_id=branch_id,
            action="start_tank_swap",
            arguments=args,
            actor_user_id=user["id"],
            actor_label=actor_label,
        )
    return resp


@router.post("/branches/{branch_id}/lpg/{source_id}/maintenance/complete", status_code=202)
def complete_lpg_tank_swap(branch_id: UUID, source_id: str, body: LpgCompleteSwapRequest, user=Depends(_user)):
    source_id = _validate_source_id(source_id)
    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id, for_update=True)
        actor_label = _actor_label(conn, user["id"], body.completed_by)
        args = {
            "completed_by": actor_label,
            "tare_kg": round(body.tare_kg, 3) if body.tare_kg is not None else None,
            "rated_capacity_kg": round(body.rated_capacity_kg, 3) if body.rated_capacity_kg is not None else None,
        }

        existing = conn.execute(
            "select id from public.lpg_commands where id=%s",
            (body.request_id,),
        ).fetchone()
        if not existing:
            active_session = conn.execute(
                """select id from public.lpg_maintenance_sessions
                   where device_id=%s and status='active' limit 1""",
                (device["id"],),
            ).fetchone()
            has_maint_telemetry = False
            if not active_session and str(device.get("status") or "").lower() != "maintenance":
                latest = conn.execute(
                    """select gateway_receipt_at, quality
                       from public.lpg_latest
                       where device_id=%s""",
                    (device["id"],),
                ).fetchone()
                if latest and isinstance(latest.get("quality"), dict):
                    receipt = _utc_dt(latest.get("gateway_receipt_at"))
                    if (
                        latest["quality"].get("maintenance_mode") is True
                        and receipt is not None
                        and (datetime.now(timezone.utc) - receipt).total_seconds() <= STALE_WINDOW_SECONDS
                    ):
                        has_maint_telemetry = True
                if not has_maint_telemetry:
                    raise HTTPException(409, "Maintenance mode is not active for this cylinder")

        resp, _created = _enqueue_lpg_command(
            conn,
            request_id=body.request_id,
            device=device,
            organization_id=organization_id,
            branch_id=branch_id,
            action="complete_tank_swap",
            arguments=args,
            actor_user_id=user["id"],
            actor_label=actor_label,
        )
    return resp


@router.post("/branches/{branch_id}/lpg/{source_id}/service-maintenance/start", status_code=202)
def start_lpg_service_maintenance(
    branch_id: UUID,
    source_id: str,
    body: LpgStartServiceMaintenanceRequest,
    user=Depends(_user),
):
    source_id = _validate_source_id(source_id)
    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id, for_update=True)
        actor_label = _actor_label(conn, user["id"], body.started_by)
        service_note = " ".join((body.service_note or "").strip().split())[:240]
        args: dict[str, Any] = {
            "started_by": actor_label,
            "service_note": service_note,
            "session_kind": body.session_kind,
        }
        if body.incident_id:
            args["incident_id"] = str(body.incident_id)

        existing = conn.execute(
            "select id from public.lpg_commands where id=%s",
            (body.request_id,),
        ).fetchone()
        if not existing:
            active_session = conn.execute(
                """select id from public.lpg_maintenance_sessions
                   where device_id=%s and status='active' limit 1""",
                (device["id"],),
            ).fetchone()
            if active_session or str(device.get("status") or "").lower() == "maintenance":
                raise HTTPException(409, "Maintenance mode is already active for this LPG node")

        resp, _created = _enqueue_lpg_command(
            conn,
            request_id=body.request_id,
            device=device,
            organization_id=organization_id,
            branch_id=branch_id,
            action="start_maintenance",
            arguments=args,
            actor_user_id=user["id"],
            actor_label=actor_label,
        )
    return resp


@router.post("/branches/{branch_id}/lpg/{source_id}/service-maintenance/complete", status_code=202)
def complete_lpg_service_maintenance(
    branch_id: UUID,
    source_id: str,
    body: LpgCompleteServiceMaintenanceRequest,
    user=Depends(_user),
):
    source_id = _validate_source_id(source_id)
    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id, for_update=True)
        actor_label = _actor_label(conn, user["id"], body.completed_by)
        service_note = " ".join((body.service_note or "").strip().split())[:240]
        args = {"completed_by": actor_label, "service_note": service_note}

        existing = conn.execute(
            "select id from public.lpg_commands where id=%s",
            (body.request_id,),
        ).fetchone()
        if not existing:
            active_session = conn.execute(
                """select id from public.lpg_maintenance_sessions
                   where device_id=%s and status='active' limit 1""",
                (device["id"],),
            ).fetchone()
            if not active_session and str(device.get("status") or "").lower() != "maintenance":
                raise HTTPException(409, "Maintenance mode is not active for this LPG node")

        resp, _created = _enqueue_lpg_command(
            conn,
            request_id=body.request_id,
            device=device,
            organization_id=organization_id,
            branch_id=branch_id,
            action="complete_maintenance",
            arguments=args,
            actor_user_id=user["id"],
            actor_label=actor_label,
        )
    return resp


@router.post("/branches/{branch_id}/lpg/{source_id}/gas-baseline", status_code=202)
def calibrate_lpg_gas_baseline(branch_id: UUID, source_id: str, body: LpgGasBaselineRequest, user=Depends(_user)):
    source_id = _validate_source_id(source_id)
    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id, for_update=True)
        actor_label = _actor_label(conn, user["id"], body.updated_by)

        cfg_row = conn.execute(
            """select mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio, mq6_ro_kohm, mq6_baseline_v,
                      gas_warn_ppm, gas_crit_ppm
               from public.lpg_node_config where device_id=%s""",
            (device["id"],),
        ).fetchone() or {}
        eff_warn = body.gas_warn_ppm if body.gas_warn_ppm is not None else (_finite_number(cfg_row.get("gas_warn_ppm")) or 20.0)
        eff_crit = body.gas_crit_ppm if body.gas_crit_ppm is not None else (_finite_number(cfg_row.get("gas_crit_ppm")) or 80.0)
        if not body.reset and eff_crit <= eff_warn:
            raise HTTPException(422, "Critical ppm threshold must exceed warning threshold")

        args: dict[str, Any] = {
            "reset": body.reset,
            "save_settings_only": body.save_settings_only,
            "updated_by": actor_label,
        }
        if not body.reset:
            if body.rl_kohm is not None:
                args["rl_kohm"] = round(body.rl_kohm, 3)
            if body.divider_ratio is not None:
                args["divider_ratio"] = round(body.divider_ratio, 3)
            if body.vcc_v is not None:
                args["vcc_v"] = round(body.vcc_v, 3)
            if body.gas_warn_ppm is not None:
                args["gas_warn_ppm"] = round(body.gas_warn_ppm, 1)
            if body.gas_crit_ppm is not None:
                args["gas_crit_ppm"] = round(body.gas_crit_ppm, 1)

        resp, _created = _enqueue_lpg_command(
            conn,
            request_id=body.request_id,
            device=device,
            organization_id=organization_id,
            branch_id=branch_id,
            action="calibrate_gas_baseline",
            arguments=args,
            actor_user_id=user["id"],
            actor_label=actor_label,
        )
    return resp


@router.put("/branches/{branch_id}/lpg/alert-settings")
def update_branch_lpg_alert_settings(branch_id: UUID, body: LpgAlertSettingsRequest, user=Depends(_user)):
    from push_notifications import (
        deferred_push_delivery,
        dispatch_post_commit_async,
        evaluate_and_dispatch_lpg_observation,
    )

    warn_ppm = round(float(body.gas_warn_ppm), 1)
    crit_ppm = round(float(body.gas_crit_ppm), 1)
    warn_kg = round(float(body.low_lpg_warn_kg), 2)
    crit_kg = round(float(body.low_lpg_crit_kg), 2)
    saved_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    with deferred_push_delivery() as push_plan:
        with _database() as conn:
            member, _ = _authorize_lpg_access(
                conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
            )
            organization_id = member["organization_id"]
            actor_label = _actor_label(conn, user["id"], body.updated_by)
            raw_settings = {
                "gas_warn_ppm": warn_ppm,
                "gas_crit_ppm": crit_ppm,
                "low_lpg_warn_kg": warn_kg,
                "low_lpg_crit_kg": crit_kg,
                "updated_by": actor_label,
                "updated_at": saved_iso,
            }
            updated_row = conn.execute(
                """update public.branches
                   set lpg_alert_settings = %s
                   where id = %s and organization_id = %s
                   returning lpg_alert_settings""",
                (Jsonb(raw_settings), branch_id, organization_id),
            ).fetchone()
            if not updated_row:
                raise HTTPException(404, "Branch not found")
            alert_settings = _serialize_branch_alert_settings(updated_row.get("lpg_alert_settings") or raw_settings)
            invalidate_branch_lpg_alert_settings_cache(branch_id)

            branch_devices = conn.execute(
                """select d.id, d.source_id, d.source_kind, d.label, d.status,
                          o.record_id, o.gateway_receipt_at, o.source_recorded_at,
                          o.cloud_received_at, o.payload, o.quality
                   from public.devices d
                   left join public.lpg_latest o on o.device_id = d.id
                   where d.branch_id=%s
                     and d.organization_id=%s
                     and d.device_type='lpg_edge_node'
                     and d.status in ('active', 'maintenance')""",
                (branch_id, organization_id),
            ).fetchall()
            eval_now = datetime.now(timezone.utc)
            for row in branch_devices:
                if not row.get("record_id"):
                    continue
                obs = _project_safety_observation(row, eval_now)
                gas_info = _gas_interpretation_from_observation(obs, alert_settings)
                try:
                    evaluate_and_dispatch_lpg_observation(
                        conn,
                        device={
                            "id": row["id"],
                            "organization_id": organization_id,
                            "branch_id": branch_id,
                            "source_id": row["source_id"],
                            "label": row.get("label") or row["source_id"],
                            "status": row.get("status") or "active",
                            "lpg_config": alert_settings,
                        },
                        observation=obs,
                        gas_info=gas_info,
                    )
                except Exception:
                    pass
    dispatch_post_commit_async(push_plan)
    return {
        "branch_id": str(branch_id),
        "alert_settings": alert_settings,
    }


def _ensure_lpg_maintenance_active(conn, device: dict[str, Any], message: str) -> None:
    """Require an active maintenance session or fresh maintenance-mode telemetry."""
    active_session = conn.execute(
        """select id from public.lpg_maintenance_sessions
           where device_id=%s and status='active' limit 1""",
        (device["id"],),
    ).fetchone()
    if active_session or str(device.get("status") or "").lower() == "maintenance":
        return
    latest = conn.execute(
        """select gateway_receipt_at, quality
           from public.lpg_latest
           where device_id=%s""",
        (device["id"],),
    ).fetchone()
    if latest and isinstance(latest.get("quality"), dict):
        receipt = _utc_dt(latest.get("gateway_receipt_at"))
        if (
            latest["quality"].get("maintenance_mode") is True
            and receipt is not None
            and (datetime.now(timezone.utc) - receipt).total_seconds() <= STALE_WINDOW_SECONDS
        ):
            return
    raise HTTPException(409, message)


@router.post("/branches/{branch_id}/lpg/{source_id}/tare-weight", status_code=202)
def set_lpg_tare_weight(branch_id: UUID, source_id: str, body: LpgTareWeightRequest, user=Depends(_user)):
    source_id = _validate_source_id(source_id)
    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id, for_update=True)
        actor_label = _actor_label(conn, user["id"], body.updated_by)

        existing = conn.execute(
            "select id from public.lpg_commands where id=%s",
            (body.request_id,),
        ).fetchone()
        if not existing:
            _ensure_lpg_maintenance_active(
                conn, device, "Put the LPG node into maintenance mode before updating tare weight"
            )

        args = {
            "tare_kg": round(body.tare_kg, 3),
            "rated_capacity_kg": round(body.rated_capacity_kg, 3),
            "updated_by": actor_label,
        }
        resp, _created = _enqueue_lpg_command(
            conn,
            request_id=body.request_id,
            device=device,
            organization_id=organization_id,
            branch_id=branch_id,
            action="set_tare_weight",
            arguments=args,
            actor_user_id=user["id"],
            actor_label=actor_label,
        )
    return resp


@router.post("/branches/{branch_id}/lpg/{source_id}/zero-empty-scale", status_code=202)
def zero_lpg_empty_scale(branch_id: UUID, source_id: str, body: LpgZeroEmptyScaleRequest, user=Depends(_user)):
    source_id = _validate_source_id(source_id)
    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id, for_update=True)
        actor_label = _actor_label(conn, user["id"], body.updated_by)

        existing = conn.execute(
            "select id from public.lpg_commands where id=%s",
            (body.request_id,),
        ).fetchone()
        if not existing:
            _ensure_lpg_maintenance_active(
                conn, device, "Put the LPG node into maintenance mode before zeroing the empty scale"
            )

        args = {
            "updated_by": actor_label,
        }
        resp, _created = _enqueue_lpg_command(
            conn,
            request_id=body.request_id,
            device=device,
            organization_id=organization_id,
            branch_id=branch_id,
            action="zero_empty_scale",
            arguments=args,
            actor_user_id=user["id"],
            actor_label=actor_label,
        )
    return resp


@router.post("/branches/{branch_id}/lpg/{source_id}/buzzer-settings", status_code=202)
def update_lpg_buzzer_settings(branch_id: UUID, source_id: str, body: LpgBuzzerSettingsRequest, user=Depends(_user)):
    source_id = _validate_source_id(source_id)
    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id, for_update=True)
        actor_label = _actor_label(conn, user["id"], body.updated_by)

        if body.enabled:
            cfg_row = conn.execute(
                "select mq6_ro_kohm from public.lpg_node_config where device_id=%s",
                (device["id"],),
            ).fetchone()
            if not cfg_row or _finite_number(cfg_row.get("mq6_ro_kohm")) is None:
                raise HTTPException(
                    422,
                    "Calibrate the MQ-6 gas baseline before syncing PPM buzzer thresholds.",
                )

        args: dict[str, Any] = {
            "enabled": bool(body.enabled),
            "match_branch": bool(body.match_branch),
            "warn_ppm": None if body.match_branch else round(float(body.warn_ppm), 1),
            "crit_ppm": None if body.match_branch else round(float(body.crit_ppm), 1),
            "updated_by": actor_label,
        }
        resp, _created = _enqueue_lpg_command(
            conn,
            request_id=body.request_id,
            device=device,
            organization_id=organization_id,
            branch_id=branch_id,
            action="update_buzzer_settings",
            arguments=args,
            actor_user_id=user["id"],
            actor_label=actor_label,
        )
    return resp


@router.post("/branches/{branch_id}/lpg/{source_id}/buzzer-test", status_code=202)
def test_lpg_buzzer(branch_id: UUID, source_id: str, body: LpgBuzzerTestRequest, user=Depends(_user)):
    source_id = _validate_source_id(source_id)
    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        organization_id = member["organization_id"]
        device = _load_lpg_device_for_branch(conn, organization_id, branch_id, source_id, for_update=True)
        actor_label = _actor_label(conn, user["id"], None)
        args: dict[str, Any] = {
            "mode": body.mode,
            "duration_ms": int(body.duration_ms),
            "updated_by": actor_label,
        }
        resp, _created = _enqueue_lpg_command(
            conn,
            request_id=body.request_id,
            device=device,
            organization_id=organization_id,
            branch_id=branch_id,
            action="test_buzzer",
            arguments=args,
            actor_user_id=user["id"],
            actor_label=actor_label,
        )
    return resp


@router.get("/branches/{branch_id}/lpg/{source_id}/commands/{command_id}")
def get_lpg_command_status(branch_id: UUID, source_id: str, command_id: UUID, user=Depends(_user)):
    source_id = _validate_source_id(source_id)
    with _database(read_only=True) as conn:
        member, _ = _authorize_lpg_access(
            conn, user["id"], branch_id, ("owner", "branch_manager", "lpg_maintenance")
        )
        row = conn.execute(
            """select c.id, c.action, c.status, c.reason, c.result_payload,
                      c.issued_at, c.expires_at, c.result_at
               from public.lpg_commands c
               join public.devices d on d.id = c.device_id
               where c.id=%s
                 and c.branch_id=%s
                 and c.organization_id=%s
                 and d.source_id=%s""",
            (command_id, branch_id, member["organization_id"], source_id),
        ).fetchone()
        if not row:
            raise HTTPException(404, "LPG command not found")

    expires_at = _utc_dt(row.get("expires_at"))
    status_val = row["status"]
    reason = row.get("reason")
    if status_val in ("queued", "dispatched") and expires_at is not None and expires_at <= datetime.now(timezone.utc):
        status_val = "expired"
        reason = reason or "Gateway did not confirm the request before timeout."

    return {
        "command_id": str(row["id"]),
        "action": row["action"],
        "status": status_val,
        "reason": reason,
        "result_payload": row.get("result_payload") or {},
        "issued_at": _utc_iso(row.get("issued_at")),
        "result_at": _utc_iso(row.get("result_at")),
    }


@router.get("/edge/lpg-commands")
def poll_edge_lpg_commands(gateway=Depends(_gateway)):
    if gateway["status"] != "active":
        raise HTTPException(403, "Gateway is not active")
    with _database() as conn:
        maybe_expire_lpg_commands(conn, gateway["id"])
        rows = conn.execute(
            """select c.id, d.source_id, c.action, c.arguments, c.issued_at, c.expires_at
               from public.lpg_commands c
               join public.devices d on d.id = c.device_id
               where c.gateway_id=%s
                 and c.status='queued'
                 and c.expires_at > now()
                 and d.device_type='lpg_edge_node'
                 and d.status in ('active', 'maintenance')
               order by c.issued_at asc
               limit 20""",
            (gateway["id"],),
        ).fetchall()
        for row in rows:
            conn.execute(
                "update public.lpg_commands set status='dispatched', dispatched_at=now() where id=%s",
                (row["id"],),
            )
        branch_alerts, _digest = get_cached_branch_lpg_alert_settings(
            conn,
            gateway.get("branch_id"),
            gateway.get("organization_id"),
        )
    return {
        "commands": [
            {
                "command_id": str(row["id"]),
                "source_id": row["source_id"],
                "action": row["action"],
                "arguments": row.get("arguments") or {},
                "issued_at": _utc_iso(row.get("issued_at")),
                "expires_at": _utc_iso(row.get("expires_at")),
            }
            for row in rows
        ],
        "alert_settings": {
            "gas_warn_ppm": branch_alerts["gas_warn_ppm"],
            "gas_crit_ppm": branch_alerts["gas_crit_ppm"],
            "low_lpg_warn_kg": branch_alerts["low_lpg_warn_kg"],
            "low_lpg_crit_kg": branch_alerts["low_lpg_crit_kg"],
        },
    }


@router.post("/edge/lpg-command-results")
def report_edge_lpg_command_result(body: EdgeLpgCommandResult, gateway=Depends(_gateway)):
    if gateway["status"] != "active":
        raise HTTPException(403, "Gateway is not active")
    from push_notifications import (
        deferred_push_delivery,
        dispatch_post_commit_async,
        evaluate_and_dispatch_lpg_maintenance_state,
    )

    with deferred_push_delivery() as push_plan:
        with _database() as conn:
            cmd = conn.execute(
                """select c.id, c.device_id, c.gateway_id, c.branch_id, c.organization_id,
                          c.action, c.arguments, c.status, c.actor_user_id, c.actor_label,
                          d.source_id, d.label
                   from public.lpg_commands c
                   join public.devices d on d.id = c.device_id
                   where c.id=%s and c.gateway_id=%s
                   for update of c""",
                (body.command_id, gateway["id"]),
            ).fetchone()
            if not cmd:
                raise HTTPException(404, "LPG command not found for gateway")

            if cmd["status"] not in {"queued", "dispatched", "unknown"}:
                if cmd["status"] != body.status:
                    raise HTTPException(409, "Conflicting LPG command result")
                return {"accepted": True}

            result_payload = body.result_payload if isinstance(body.result_payload, dict) else {}
            maint_transition: dict[str, Any] | None = None
            if body.status == "succeeded":
                action = cmd["action"]
                args = cmd.get("arguments") if isinstance(cmd.get("arguments"), dict) else {}
                if action in ("start_tank_swap", "start_maintenance"):
                    session_raw = result_payload.get("session_id")
                    try:
                        session_uuid = UUID(str(session_raw)) if session_raw else uuid4()
                    except ValueError:
                        session_uuid = uuid4()
                    started_at = _utc_dt(result_payload.get("started_at")) or datetime.now(timezone.utc)
                    started_by = _clean_label(result_payload.get("started_by") or cmd.get("actor_label"), "Operator")
                    service_note = (result_payload.get("service_note") or args.get("service_note") or "")[:240] or None
                    raw_kind = str(
                        result_payload.get("session_kind")
                        or args.get("session_kind")
                        or ("tank_swap" if action == "start_tank_swap" else "maintenance")
                    ).strip()
                    session_kind = (
                        raw_kind
                        if raw_kind in ("tank_swap", "maintenance", "incident_inspection")
                        else "maintenance"
                    )
                    raw_inc = result_payload.get("incident_id") or args.get("incident_id")
                    try:
                        session_incident_id = UUID(str(raw_inc)) if raw_inc else None
                    except ValueError:
                        session_incident_id = None
                    conn.execute(
                        """update public.lpg_maintenance_sessions
                           set status='cancelled'
                           where device_id=%s and status='active'""",
                        (cmd["device_id"],),
                    )
                    conn.execute(
                        """insert into public.lpg_maintenance_sessions
                           (id, device_id, gateway_id, branch_id, organization_id, source_id,
                            status, origin, session_kind, incident_id, started_by_label, started_by_user_id, service_note, started_at)
                           values (%s, %s, %s, %s, %s, %s, 'active', 'cloud', %s, %s, %s, %s, %s, %s)
                           on conflict (id) do update set
                               status='active',
                               session_kind=excluded.session_kind,
                               incident_id=coalesce(excluded.incident_id, public.lpg_maintenance_sessions.incident_id),
                               started_by_label=excluded.started_by_label,
                               service_note=excluded.service_note,
                               started_at=excluded.started_at""",
                        (
                            session_uuid,
                            cmd["device_id"],
                            cmd["gateway_id"],
                            cmd["branch_id"],
                            cmd["organization_id"],
                            cmd["source_id"],
                            session_kind,
                            session_incident_id,
                            started_by,
                            cmd["actor_user_id"],
                            service_note,
                            started_at,
                        ),
                    )
                    maint_transition = {
                        "is_maint": True,
                        "occurred_at": started_at,
                        "session_kind": session_kind,
                        "started_by": started_by,
                        "service_note": service_note,
                    }
                elif action == "complete_maintenance":
                    completed_at = _utc_dt(result_payload.get("completed_at")) or datetime.now(timezone.utc)
                    completed_by = _clean_label(result_payload.get("completed_by") or cmd.get("actor_label"), "Operator")
                    conn.execute(
                        """update public.lpg_maintenance_sessions
                           set status='completed',
                               completed_at=%s,
                               completed_by_label=%s,
                               completed_by_user_id=%s
                           where device_id=%s and status='active'""",
                        (
                            completed_at,
                            completed_by,
                            cmd["actor_user_id"],
                            cmd["device_id"],
                        ),
                    )
                    maint_transition = {"is_maint": False, "occurred_at": completed_at}
                elif action == "complete_tank_swap":
                    completed_at = _utc_dt(result_payload.get("completed_at")) or datetime.now(timezone.utc)
                    completed_by = _clean_label(result_payload.get("completed_by") or cmd.get("actor_label"), "Operator")
                    tare_kg = _finite_number(result_payload.get("tare_kg") if "tare_kg" in result_payload else args.get("tare_kg"))
                    cap_kg = _finite_number(result_payload.get("rated_capacity_kg") if "rated_capacity_kg" in result_payload else args.get("rated_capacity_kg"))
                    verified_samples = result_payload.get("verified_samples")
                    conn.execute(
                        """update public.lpg_maintenance_sessions
                           set status='completed',
                               completed_at=%s,
                               completed_by_label=%s,
                               completed_by_user_id=%s,
                               new_tare_kg=%s,
                               new_capacity_kg=%s,
                               verified_samples=%s
                           where device_id=%s and status='active'""",
                        (
                            completed_at,
                            completed_by,
                            cmd["actor_user_id"],
                            tare_kg,
                            cap_kg,
                            Jsonb(verified_samples) if verified_samples is not None else None,
                            cmd["device_id"],
                        ),
                    )
                    conn.execute(
                        """insert into public.lpg_node_config
                           (device_id, organization_id, branch_id, gateway_id, source_id,
                            cylinder_tare_kg, rated_capacity_kg, updated_by_label, updated_by_user_id, updated_at)
                           values (%s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                           on conflict (device_id) do update set
                               cylinder_tare_kg=coalesce(excluded.cylinder_tare_kg, public.lpg_node_config.cylinder_tare_kg),
                               rated_capacity_kg=coalesce(excluded.rated_capacity_kg, public.lpg_node_config.rated_capacity_kg),
                               updated_by_label=excluded.updated_by_label,
                               updated_by_user_id=excluded.updated_by_user_id,
                               updated_at=now()""",
                        (
                            cmd["device_id"],
                            cmd["organization_id"],
                            cmd["branch_id"],
                            cmd["gateway_id"],
                            cmd["source_id"],
                            tare_kg,
                            cap_kg,
                            completed_by,
                            cmd["actor_user_id"],
                        ),
                    )
                    if cap_kg is not None and cap_kg > 0:
                        conn.execute(
                            "update public.devices set capacity_kg=%s, updated_at=now() where id=%s",
                            (cap_kg, cmd["device_id"]),
                        )
                    maint_transition = {"is_maint": False, "occurred_at": completed_at}
            elif action == "set_tare_weight":
                tare_kg = _finite_number(result_payload.get("tare_kg") if "tare_kg" in result_payload else args.get("tare_kg"))
                cap_kg = _finite_number(result_payload.get("rated_capacity_kg") if "rated_capacity_kg" in result_payload else args.get("rated_capacity_kg"))
                updated_by = _clean_label(result_payload.get("updated_by") or cmd.get("actor_label"), "Operator")
                conn.execute(
                    """insert into public.lpg_node_config
                       (device_id, organization_id, branch_id, gateway_id, source_id,
                        cylinder_tare_kg, rated_capacity_kg, updated_by_label, updated_by_user_id, updated_at)
                       values (%s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                       on conflict (device_id) do update set
                           cylinder_tare_kg=coalesce(excluded.cylinder_tare_kg, public.lpg_node_config.cylinder_tare_kg),
                           rated_capacity_kg=coalesce(excluded.rated_capacity_kg, public.lpg_node_config.rated_capacity_kg),
                           updated_by_label=excluded.updated_by_label,
                           updated_by_user_id=excluded.updated_by_user_id,
                           updated_at=now()""",
                    (
                        cmd["device_id"],
                        cmd["organization_id"],
                        cmd["branch_id"],
                        cmd["gateway_id"],
                        cmd["source_id"],
                        tare_kg,
                        cap_kg,
                        updated_by,
                        cmd["actor_user_id"],
                    ),
                )
                if cap_kg is not None and cap_kg > 0:
                    conn.execute(
                        "update public.devices set capacity_kg=%s, updated_at=now() where id=%s",
                        (cap_kg, cmd["device_id"]),
                    )
            elif action == "calibrate_gas_baseline":
                vcc_v = _finite_number(result_payload.get("mq6_vcc_v")) or 5.0
                rl_kohm = _finite_number(result_payload.get("mq6_rl_kohm")) or 20.0
                divider_ratio = _finite_number(result_payload.get("mq6_divider_ratio")) or 1.0
                ro_kohm = _finite_number(result_payload.get("mq6_ro_kohm"))
                baseline_v = _finite_number(result_payload.get("mq6_baseline_v"))
                warn_ppm = _finite_number(result_payload.get("gas_warn_ppm")) or 20.0
                crit_ppm = _finite_number(result_payload.get("gas_crit_ppm")) or 80.0
                updated_by = _clean_label(cmd.get("actor_label"), "Operator")
                conn.execute(
                    """insert into public.lpg_node_config
                       (device_id, organization_id, branch_id, gateway_id, source_id,
                        mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio, mq6_ro_kohm, mq6_baseline_v,
                        gas_warn_ppm, gas_crit_ppm, updated_by_label, updated_by_user_id, updated_at)
                       values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                       on conflict (device_id) do update set
                           mq6_vcc_v=excluded.mq6_vcc_v,
                           mq6_rl_kohm=excluded.mq6_rl_kohm,
                           mq6_divider_ratio=excluded.mq6_divider_ratio,
                           mq6_ro_kohm=excluded.mq6_ro_kohm,
                           mq6_baseline_v=excluded.mq6_baseline_v,
                           updated_by_label=excluded.updated_by_label,
                           updated_by_user_id=excluded.updated_by_user_id,
                           updated_at=now()""",
                    (
                        cmd["device_id"],
                        cmd["organization_id"],
                        cmd["branch_id"],
                        cmd["gateway_id"],
                        cmd["source_id"],
                        vcc_v,
                        rl_kohm,
                        divider_ratio,
                        ro_kohm,
                        baseline_v,
                        warn_ppm,
                        crit_ppm,
                        updated_by,
                        cmd["actor_user_id"],
                    ),
                )
            elif action == "update_buzzer_settings":
                bz_enabled = bool(result_payload.get("buzzer_enabled", args.get("enabled", True)))
                bz_match = bool(result_payload.get("buzzer_match_branch", args.get("match_branch", True)))
                bz_warn_ppm = None if bz_match else _finite_number(result_payload.get("buzzer_warn_ppm", args.get("warn_ppm")))
                bz_crit_ppm = None if bz_match else _finite_number(result_payload.get("buzzer_crit_ppm", args.get("crit_ppm")))
                bz_warn_v = _finite_number(result_payload.get("buzzer_warn_v"))
                bz_alarm_v = _finite_number(result_payload.get("buzzer_alarm_v"))
                updated_by = _clean_label(cmd.get("actor_label"), "Operator")
                conn.execute(
                    """insert into public.lpg_node_config
                       (device_id, organization_id, branch_id, gateway_id, source_id,
                        buzzer_enabled, buzzer_match_branch, buzzer_warn_ppm, buzzer_crit_ppm,
                        buzzer_warn_v, buzzer_alarm_v, updated_by_label, updated_by_user_id, updated_at)
                       values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                       on conflict (device_id) do update set
                           buzzer_enabled=excluded.buzzer_enabled,
                           buzzer_match_branch=excluded.buzzer_match_branch,
                           buzzer_warn_ppm=excluded.buzzer_warn_ppm,
                           buzzer_crit_ppm=excluded.buzzer_crit_ppm,
                           buzzer_warn_v=excluded.buzzer_warn_v,
                           buzzer_alarm_v=excluded.buzzer_alarm_v,
                           updated_by_label=excluded.updated_by_label,
                           updated_by_user_id=excluded.updated_by_user_id,
                           updated_at=now()""",
                    (
                        cmd["device_id"],
                        cmd["organization_id"],
                        cmd["branch_id"],
                        cmd["gateway_id"],
                        cmd["source_id"],
                        bz_enabled,
                        bz_match,
                        bz_warn_ppm,
                        bz_crit_ppm,
                        bz_warn_v,
                        bz_alarm_v,
                        updated_by,
                        cmd["actor_user_id"],
                    ),
                )

            conn.execute(
                """update public.lpg_commands
                   set status=%s, reason=%s, result_payload=%s, result_at=now()
                   where id=%s""",
                (body.status, body.reason, Jsonb(result_payload), body.command_id),
            )
            if maint_transition is not None:
                try:
                    with conn.transaction():
                        evaluate_and_dispatch_lpg_maintenance_state(
                            conn,
                            device={
                                "id": cmd["device_id"],
                                "organization_id": cmd["organization_id"],
                                "branch_id": cmd["branch_id"],
                                "source_id": cmd["source_id"],
                                "label": cmd.get("label") or cmd["source_id"],
                            },
                            **maint_transition,
                        )
                except Exception:
                    pass
    dispatch_post_commit_async(push_plan)
    return {"accepted": True}


@router.post("/edge/lpg-state")
def sync_edge_lpg_state(body: EdgeLpgStateSyncRequest, gateway=Depends(_gateway)):
    if gateway["status"] != "active":
        raise HTTPException(403, "Gateway is not active")
    from push_notifications import (
        deferred_push_delivery,
        dispatch_post_commit_async,
        evaluate_and_dispatch_lpg_maintenance_state,
    )

    with deferred_push_delivery() as push_plan:
        with _database() as conn:
            device_rows = conn.execute(
                """select id, source_id, label, status
                   from public.devices
                   where gateway_id=%s
                     and device_type='lpg_edge_node'
                     and status in ('active', 'maintenance')""",
                (gateway["id"],),
            ).fetchall()
            devices_by_source = {row["source_id"]: row["id"] for row in device_rows}
            device_info_by_source = {
                row["source_id"]: {
                    "id": row["id"],
                    "organization_id": gateway["organization_id"],
                    "branch_id": gateway["branch_id"],
                    "source_id": row["source_id"],
                    "label": row.get("label") or row["source_id"],
                    "status": row.get("status") or "active",
                }
                for row in device_rows
            }

        for cfg in body.configs:
            device_id = devices_by_source.get(cfg.source_id)
            if not device_id:
                continue
            conn.execute(
                """insert into public.lpg_node_config
                   (device_id, organization_id, branch_id, gateway_id, source_id,
                    mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio, mq6_ro_kohm, mq6_baseline_v,
                    gas_warn_ppm, gas_crit_ppm,
                    cylinder_tare_kg, rated_capacity_kg, stability_tolerance_kg,
                    buzzer_enabled, buzzer_match_branch, buzzer_warn_ppm, buzzer_crit_ppm,
                    buzzer_warn_v, buzzer_alarm_v, updated_by_label, updated_at)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                   on conflict (device_id) do update set
                       mq6_vcc_v=excluded.mq6_vcc_v,
                       mq6_rl_kohm=excluded.mq6_rl_kohm,
                       mq6_divider_ratio=excluded.mq6_divider_ratio,
                       mq6_ro_kohm=excluded.mq6_ro_kohm,
                       mq6_baseline_v=excluded.mq6_baseline_v,
                       cylinder_tare_kg=coalesce(excluded.cylinder_tare_kg, public.lpg_node_config.cylinder_tare_kg),
                       rated_capacity_kg=coalesce(excluded.rated_capacity_kg, public.lpg_node_config.rated_capacity_kg),
                       stability_tolerance_kg=excluded.stability_tolerance_kg,
                       buzzer_enabled=coalesce(excluded.buzzer_enabled, public.lpg_node_config.buzzer_enabled),
                       buzzer_match_branch=coalesce(excluded.buzzer_match_branch, public.lpg_node_config.buzzer_match_branch),
                       buzzer_warn_ppm=case
                           when excluded.buzzer_match_branch is true then null
                           when excluded.buzzer_match_branch is false then excluded.buzzer_warn_ppm
                           else public.lpg_node_config.buzzer_warn_ppm
                       end,
                       buzzer_crit_ppm=case
                           when excluded.buzzer_match_branch is true then null
                           when excluded.buzzer_match_branch is false then excluded.buzzer_crit_ppm
                           else public.lpg_node_config.buzzer_crit_ppm
                       end,
                       buzzer_warn_v=coalesce(excluded.buzzer_warn_v, public.lpg_node_config.buzzer_warn_v),
                       buzzer_alarm_v=coalesce(excluded.buzzer_alarm_v, public.lpg_node_config.buzzer_alarm_v),
                       updated_by_label=coalesce(excluded.updated_by_label, public.lpg_node_config.updated_by_label),
                       updated_at=now()""",
                (
                    device_id,
                    gateway["organization_id"],
                    gateway["branch_id"],
                    gateway["id"],
                    cfg.source_id,
                    cfg.mq6_vcc_v,
                    cfg.mq6_rl_kohm,
                    cfg.mq6_divider_ratio,
                    cfg.mq6_ro_kohm,
                    cfg.mq6_baseline_v,
                    cfg.gas_warn_ppm,
                    cfg.gas_crit_ppm,
                    cfg.cylinder_tare_kg,
                    cfg.rated_capacity_kg,
                    cfg.stability_tolerance_kg,
                    True if cfg.buzzer_enabled is None else cfg.buzzer_enabled,
                    True if cfg.buzzer_match_branch is None else cfg.buzzer_match_branch,
                    cfg.buzzer_warn_ppm,
                    cfg.buzzer_crit_ppm,
                    cfg.buzzer_warn_v,
                    cfg.buzzer_alarm_v,
                    _clean_label(cfg.updated_by, "Local staff") if cfg.updated_by else None,
                ),
            )
            if cfg.rated_capacity_kg is not None and cfg.rated_capacity_kg > 0:
                conn.execute(
                    "update public.devices set capacity_kg=%s, updated_at=now() where id=%s",
                    (cfg.rated_capacity_kg, device_id),
                )

        if body.active_source_ids is not None:
            active_device_ids = [
                devices_by_source[src]
                for src in body.active_source_ids
                if src in devices_by_source
            ]
            for src, device_id in devices_by_source.items():
                if src not in body.active_source_ids:
                    conn.execute(
                        """update public.lpg_maintenance_sessions
                           set status='completed', completed_at=coalesce(completed_at, now())
                           where device_id=%s and status='active'""",
                        (device_id,),
                    )
            del active_device_ids

        for sess in body.sessions:
            device_id = devices_by_source.get(sess.source_id)
            if not device_id:
                continue
            if sess.status == "active":
                conn.execute(
                    """update public.lpg_maintenance_sessions
                       set status='cancelled'
                       where device_id=%s and status='active' and id <> %s""",
                    (device_id, sess.session_id),
                )
            conn.execute(
                """insert into public.lpg_maintenance_sessions
                   (id, device_id, gateway_id, branch_id, organization_id, source_id,
                    status, origin, session_kind, incident_id, started_by_label, service_note, started_at,
                    completed_at, completed_by_label, new_tare_kg, new_capacity_kg, verified_samples)
                   values (%s, %s, %s, %s, %s, %s, %s, 'gateway', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   on conflict (id) do update set
                       status=excluded.status,
                       session_kind=excluded.session_kind,
                       incident_id=coalesce(excluded.incident_id, public.lpg_maintenance_sessions.incident_id),
                       completed_at=coalesce(excluded.completed_at, public.lpg_maintenance_sessions.completed_at),
                       completed_by_label=coalesce(excluded.completed_by_label, public.lpg_maintenance_sessions.completed_by_label),
                       new_tare_kg=coalesce(excluded.new_tare_kg, public.lpg_maintenance_sessions.new_tare_kg),
                       new_capacity_kg=coalesce(excluded.new_capacity_kg, public.lpg_maintenance_sessions.new_capacity_kg),
                       verified_samples=coalesce(excluded.verified_samples, public.lpg_maintenance_sessions.verified_samples)""",
                (
                    sess.session_id,
                    device_id,
                    gateway["id"],
                    gateway["branch_id"],
                    gateway["organization_id"],
                    sess.source_id,
                    sess.status,
                    sess.session_kind,
                    sess.incident_id,
                    _clean_label(sess.started_by, "Local staff"),
                    (sess.service_note or "")[:240] or None,
                    _utc_dt(sess.started_at) or datetime.now(timezone.utc),
                    _utc_dt(sess.completed_at),
                    _clean_label(sess.completed_by, "Local staff") if sess.completed_by else None,
                    sess.new_tare_kg,
                    sess.new_capacity_kg,
                    Jsonb(sess.verified_samples) if sess.verified_samples is not None else None,
                ),
            )

            try:
                active_by_device: dict[Any, dict[str, Any]] = {}
                for sess in body.sessions:
                    dev_id = devices_by_source.get(sess.source_id)
                    if dev_id and sess.status == "active":
                        active_by_device[dev_id] = {
                            "session_kind": sess.session_kind,
                            "started_by": sess.started_by,
                            "service_note": sess.service_note,
                            "occurred_at": _utc_dt(sess.started_at) or datetime.now(timezone.utc),
                        }
                active_set = set(body.active_source_ids or [])
                now_utc = datetime.now(timezone.utc)
                for src, dev_info in device_info_by_source.items():
                    active_meta = active_by_device.get(dev_info["id"])
                    is_maint = (
                        str(dev_info.get("status") or "").lower() == "maintenance"
                        or src in active_set
                        or active_meta is not None
                    )
                    with conn.transaction():
                        evaluate_and_dispatch_lpg_maintenance_state(
                            conn,
                            device=dev_info,
                            is_maint=is_maint,
                            occurred_at=(active_meta["occurred_at"] if active_meta else now_utc),
                            session_kind=(active_meta["session_kind"] if active_meta else None),
                            started_by=(active_meta["started_by"] if active_meta else None),
                            service_note=(active_meta["service_note"] if active_meta else None),
                        )
            except Exception:
                pass
    dispatch_post_commit_async(push_plan)
    return {"accepted": True}


def _avg_rounded(acc: list[float] | None, digits: int) -> float | None:
    if not acc or acc[1] <= 0:
        return None
    return round(acc[0] / acc[1], digits)


def _extract_lpg_stat_metrics(payload: Any, quality: Any) -> dict[str, float | None]:
    p = payload if isinstance(payload, dict) else {}
    q = quality if isinstance(quality, dict) else {}

    gas_ppm: float | None = None
    if q.get("ppm_calibrated") is True and q.get("gas_condition") not in (
        "unconfigured",
        "out_of_range",
        "unavailable",
    ):
        cand_ppm = _finite_number(p.get("estimated_ppm"))
        if cand_ppm is not None and cand_ppm >= 0.0:
            gas_ppm = cand_ppm

    weight_paused = bool(q.get("maintenance_mode") is True or q.get("weight_evaluation_paused") is True)
    lpg_weight_kg: float | None = None
    lpg_percent: float | None = None
    if q.get("weight_valid") is not False and not weight_paused:
        cand_kg = _finite_number(p.get("lpg_weight_kg"))
        if cand_kg is not None and cand_kg >= 0.0:
            lpg_weight_kg = cand_kg
        cand_pct = _finite_number(p.get("lpg_percent"))
        if cand_pct is not None and 0.0 <= cand_pct <= 100.0:
            lpg_percent = cand_pct

    temperature: float | None = None
    if q.get("temperature_valid") is not False:
        temperature = _finite_number(p.get("temperature"))

    humidity: float | None = None
    if q.get("humidity_valid") is not False:
        cand_hum = _finite_number(p.get("humidity"))
        if cand_hum is not None and 0.0 <= cand_hum <= 100.0:
            humidity = cand_hum

    return {
        "gas_ppm": gas_ppm,
        "lpg_weight_kg": lpg_weight_kg,
        "lpg_percent": lpg_percent,
        "temperature": temperature,
        "humidity": humidity,
    }


def _new_lpg_bucket_acc() -> dict[str, Any]:
    return {
        "sample_count": 0,
        "gas_ppm": [0.0, 0],
        "lpg_weight_kg": [0.0, 0],
        "lpg_percent": [0.0, 0],
        "temperature": [0.0, 0],
        "humidity": [0.0, 0],
    }


def _add_lpg_sample_to_acc(acc: dict[str, Any], metrics: dict[str, float | None]) -> None:
    acc["sample_count"] += 1
    for key in ("gas_ppm", "lpg_weight_kg", "lpg_percent", "temperature", "humidity"):
        val = metrics.get(key)
        if val is not None:
            acc[key][0] += val
            acc[key][1] += 1


def aggregate_lpg_device_statistics(
    *,
    source_id: str,
    period: LpgStatsPeriod,
    rows: list[dict[str, Any]],
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Aggregate recorded LPG, weight, temperature, and humidity readings in Asia/Kuala_Lumpur."""
    current_utc = _utc_dt(now_utc) or datetime.now(timezone.utc)
    now_local = current_utc.astimezone(MYT_ZONE)
    today_myt = now_local.date()

    first_day = (
        None
        if period == "all"
        else today_myt - timedelta(days={"day": 1, "week": 7, "biweek": 14, "month": 30}[period] - 1)
    )
    start_utc = (
        None
        if first_day is None
        else datetime.combine(first_day, datetime.min.time(), MYT_ZONE).astimezone(timezone.utc)
    )

    totals = _new_lpg_bucket_acc()
    peak_gas_ppm: float | None = None
    latest_ts: datetime | None = None
    latest_metrics: dict[str, float | None] = {
        "gas_ppm": None,
        "lpg_weight_kg": None,
        "lpg_percent": None,
        "temperature": None,
        "humidity": None,
    }
    valid_samples: list[tuple[datetime, dict[str, float | None]]] = []

    if rows and "bucket_at" in rows[0]:
        for row in rows:
            sample_at = _utc_dt(row.get("bucket_at"))
            if sample_at is None:
                continue
            if start_utc is not None and sample_at < start_utc:
                continue
            if first_day is not None and sample_at.astimezone(MYT_ZONE).date() < first_day:
                continue
            row_count = int(row.get("sample_count") or 0)
            if row_count <= 0:
                continue
            totals["sample_count"] += row_count
            row_metrics: dict[str, tuple[float, int]] = {}
            for key in ("gas_ppm", "lpg_weight_kg", "lpg_percent", "temperature", "humidity"):
                s_val = _finite_number(row.get(f"sum_{key}"))
                c_val = int(row.get(f"cnt_{key}") or 0)
                if s_val is not None and c_val > 0:
                    totals[key][0] += s_val
                    totals[key][1] += c_val
                    row_metrics[key] = (s_val, c_val)
                else:
                    row_metrics[key] = (0.0, 0)
            row_peak = _finite_number(row.get("peak_gas_ppm"))
            if row_peak is not None and (peak_gas_ppm is None or row_peak > peak_gas_ppm):
                peak_gas_ppm = round(row_peak, 1)
            row_latest_at = _utc_dt(row.get("latest_sample_at")) or sample_at
            if latest_ts is None or row_latest_at >= latest_ts:
                latest_ts = row_latest_at
                for key in ("gas_ppm", "lpg_weight_kg", "lpg_percent", "temperature", "humidity"):
                    l_val = _finite_number(row.get(f"latest_{key}"))
                    if l_val is not None:
                        latest_metrics[key] = l_val
            valid_samples.append((sample_at, {"__agg__": (row_count, row_metrics)}))
    else:
        for row in rows:
            quality = row.get("quality") if isinstance(row.get("quality"), dict) else {}
            payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
            receipt = _utc_dt(row.get("gateway_receipt_at"))
            source_rec = _utc_dt(row.get("source_recorded_at"))
            source_time_quality = str(quality.get("source_time_quality") or "unknown")
            trusted = source_time_quality in ("device_reported", "assumed_utc")
            if trusted and source_rec is not None and receipt is not None and source_rec <= receipt + timedelta(seconds=60):
                sample_at = min(source_rec, receipt)
            else:
                sample_at = receipt if receipt is not None else source_rec
            if sample_at is None:
                continue
            if start_utc is not None and sample_at < start_utc:
                continue
            if first_day is not None and sample_at.astimezone(MYT_ZONE).date() < first_day:
                continue

            metrics = _extract_lpg_stat_metrics(payload, quality)
            valid_samples.append((sample_at, metrics))
            _add_lpg_sample_to_acc(totals, metrics)

            if metrics["gas_ppm"] is not None:
                if peak_gas_ppm is None or metrics["gas_ppm"] > peak_gas_ppm:
                    peak_gas_ppm = round(metrics["gas_ppm"], 1)

            if latest_ts is None or sample_at >= latest_ts:
                latest_ts = sample_at
                for key, val in metrics.items():
                    if val is not None:
                        latest_metrics[key] = val

    series: list[dict[str, Any]] = []
    granularity: str = "day"

    if period == "day":
        minute_buckets: dict[datetime, dict[str, Any]] = {}
        for sample_at, metrics in valid_samples:
            local_min = sample_at.astimezone(MYT_ZONE).replace(second=0, microsecond=0)
            acc = minute_buckets.setdefault(local_min, _new_lpg_bucket_acc())
            if "__agg__" in metrics:
                row_count, row_metrics = metrics["__agg__"]  # type: ignore[misc]
                acc["sample_count"] += row_count
                for key in ("gas_ppm", "lpg_weight_kg", "lpg_percent", "temperature", "humidity"):
                    s_val, c_val = row_metrics[key]
                    acc[key][0] += s_val
                    acc[key][1] += c_val
            else:
                _add_lpg_sample_to_acc(acc, metrics)

        active_count = len(minute_buckets)
        if active_count <= 180:
            step_minutes = 1
            granularity = "minute"
        elif active_count <= 720:
            step_minutes = 5
            granularity = "5min"
        else:
            step_minutes = 15
            granularity = "15min"

        if step_minutes == 1:
            grouped = minute_buckets
        else:
            grouped = {}
            for local_min, metrics_acc in minute_buckets.items():
                floored_minute = (local_min.minute // step_minutes) * step_minutes
                slot = local_min.replace(minute=floored_minute)
                target = grouped.setdefault(slot, _new_lpg_bucket_acc())
                target["sample_count"] += metrics_acc["sample_count"]
                for key in ("gas_ppm", "lpg_weight_kg", "lpg_percent", "temperature", "humidity"):
                    target[key][0] += metrics_acc[key][0]
                    target[key][1] += metrics_acc[key][1]

        for slot_dt in sorted(grouped):
            acc = grouped[slot_dt]
            series.append({
                "bucket": slot_dt.strftime("%Y-%m-%dT%H:%M"),
                "label": slot_dt.strftime("%H:%M"),
                "sample_count": acc["sample_count"],
                "avg_gas_ppm": _avg_rounded(acc["gas_ppm"], 1),
                "avg_lpg_weight_kg": _avg_rounded(acc["lpg_weight_kg"], 2),
                "avg_lpg_percent": _avg_rounded(acc["lpg_percent"], 1),
                "avg_temperature": _avg_rounded(acc["temperature"], 1),
                "avg_humidity": _avg_rounded(acc["humidity"], 1),
            })
    elif valid_samples:
        day_buckets: dict[Any, dict[str, Any]] = {}
        earliest_observed_day = today_myt
        for sample_at, metrics in valid_samples:
            local_day = sample_at.astimezone(MYT_ZONE).date()
            if local_day < earliest_observed_day:
                earliest_observed_day = local_day
            acc = day_buckets.setdefault(local_day, _new_lpg_bucket_acc())
            if "__agg__" in metrics:
                row_count, row_metrics = metrics["__agg__"]  # type: ignore[misc]
                acc["sample_count"] += row_count
                for key in ("gas_ppm", "lpg_weight_kg", "lpg_percent", "temperature", "humidity"):
                    s_val, c_val = row_metrics[key]
                    acc[key][0] += s_val
                    acc[key][1] += c_val
            else:
                _add_lpg_sample_to_acc(acc, metrics)

        if first_day is not None:
            axis_start = first_day
        else:
            total_span = min((today_myt - earliest_observed_day).days + 1, 3650)
            axis_start = today_myt - timedelta(days=total_span - 1)

        axis_days = (today_myt - axis_start).days + 1
        for offset in range(axis_days):
            day = axis_start + timedelta(days=offset)
            acc = day_buckets.get(day)
            series.append({
                "bucket": day.isoformat(),
                "label": day.strftime("%d %b"),
                "sample_count": acc["sample_count"] if acc else 0,
                "avg_gas_ppm": _avg_rounded(acc["gas_ppm"], 1) if acc else None,
                "avg_lpg_weight_kg": _avg_rounded(acc["lpg_weight_kg"], 2) if acc else None,
                "avg_lpg_percent": _avg_rounded(acc["lpg_percent"], 1) if acc else None,
                "avg_temperature": _avg_rounded(acc["temperature"], 1) if acc else None,
                "avg_humidity": _avg_rounded(acc["humidity"], 1) if acc else None,
            })

    return {
        "source_id": source_id,
        "period": period,
        "granularity": granularity,
        "timezone": "Asia/Kuala_Lumpur",
        "summary": {
            "sample_count": totals["sample_count"],
            "latest_gas_ppm": round(latest_metrics["gas_ppm"], 1) if latest_metrics["gas_ppm"] is not None else None,
            "latest_lpg_weight_kg": round(latest_metrics["lpg_weight_kg"], 2) if latest_metrics["lpg_weight_kg"] is not None else None,
            "latest_lpg_percent": round(latest_metrics["lpg_percent"], 1) if latest_metrics["lpg_percent"] is not None else None,
            "latest_temperature": round(latest_metrics["temperature"], 1) if latest_metrics["temperature"] is not None else None,
            "latest_humidity": round(latest_metrics["humidity"], 1) if latest_metrics["humidity"] is not None else None,
            "avg_gas_ppm": _avg_rounded(totals["gas_ppm"], 1),
            "peak_gas_ppm": peak_gas_ppm,
            "avg_lpg_weight_kg": _avg_rounded(totals["lpg_weight_kg"], 2),
            "avg_temperature": _avg_rounded(totals["temperature"], 1),
            "avg_humidity": _avg_rounded(totals["humidity"], 1),
        },
        "series": series,
    }


@router.get("/branches/{branch_id}/lpg/{source_id}/statistics")
def get_lpg_device_statistics(
    branch_id: UUID,
    source_id: str,
    period: LpgStatsPeriod = "day",
    user=Depends(_user),
):
    source_id = _validate_source_id(source_id)
    now_utc = datetime.now(timezone.utc)
    today_myt = now_utc.astimezone(MYT_ZONE).date()
    first_day = (
        None
        if period == "all"
        else today_myt - timedelta(days={"day": 1, "week": 7, "biweek": 14, "month": 30}[period] - 1)
    )
    start_utc = (
        None
        if first_day is None
        else datetime.combine(first_day, datetime.min.time(), MYT_ZONE).astimezone(timezone.utc)
    )

    with _database(read_only=True) as conn:
        member, _ = _authorize_lpg_access(
            conn,
            user["id"],
            branch_id,
            ("owner", "branch_manager", "lpg_maintenance"),
        )
        device = _load_lpg_device_for_branch(
            conn,
            member["organization_id"],
            branch_id,
            source_id,
        )
        trunc_unit = "minute" if period == "day" else "day"
        num_re = r"^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$"
        time_filter = "" if start_utc is None else "and o.effective_at >= %s"
        sql_params: tuple[Any, ...] = (
            (trunc_unit, member["organization_id"], branch_id, member["organization_id"], branch_id, source_id)
            if start_utc is None
            else (trunc_unit, member["organization_id"], branch_id, member["organization_id"], branch_id, source_id, start_utc)
        )
        rows = conn.execute(
            f"""with parsed as materialized (
                    select
                        o.id,
                        o.effective_at,
                        (date_trunc(%s, o.effective_at at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur') as bucket_at,
                        case
                            when o.quality->>'ppm_calibrated' = 'true'
                             and coalesce(o.quality->>'gas_condition', '') not in ('unconfigured', 'out_of_range', 'unavailable')
                             and (o.payload->>'estimated_ppm') ~ '{num_re}'
                             and (o.payload->>'estimated_ppm')::double precision >= 0
                            then (o.payload->>'estimated_ppm')::double precision
                        end as gas_ppm,
                        case
                            when coalesce(o.quality->>'weight_valid', 'true') <> 'false'
                             and coalesce(o.quality->>'maintenance_mode', 'false') <> 'true'
                             and coalesce(o.quality->>'weight_evaluation_paused', 'false') <> 'true'
                             and (o.payload->>'lpg_weight_kg') ~ '{num_re}'
                             and (o.payload->>'lpg_weight_kg')::double precision >= 0
                            then (o.payload->>'lpg_weight_kg')::double precision
                        end as lpg_weight_kg,
                        case
                            when coalesce(o.quality->>'weight_valid', 'true') <> 'false'
                             and coalesce(o.quality->>'maintenance_mode', 'false') <> 'true'
                             and coalesce(o.quality->>'weight_evaluation_paused', 'false') <> 'true'
                             and (o.payload->>'lpg_percent') ~ '{num_re}'
                             and (o.payload->>'lpg_percent')::double precision between 0 and 100
                            then (o.payload->>'lpg_percent')::double precision
                        end as lpg_percent,
                        case
                            when coalesce(o.quality->>'temperature_valid', 'true') <> 'false'
                             and (o.payload->>'temperature') ~ '{num_re}'
                            then (o.payload->>'temperature')::double precision
                        end as temperature,
                        case
                            when coalesce(o.quality->>'humidity_valid', 'true') <> 'false'
                             and (o.payload->>'humidity') ~ '{num_re}'
                             and (o.payload->>'humidity')::double precision between 0 and 100
                            then (o.payload->>'humidity')::double precision
                        end as humidity
                    from public.telemetry_observations o
                    join public.devices d_hist on d_hist.id = o.device_id
                    where o.organization_id = %s
                      and o.branch_id = %s
                      and d_hist.organization_id = %s
                      and d_hist.branch_id = %s
                      and d_hist.source_id = %s
                      and d_hist.device_type = 'lpg_edge_node'
                      {time_filter}
                )
                select
                    bucket_at,
                    max(effective_at) as latest_sample_at,
                    count(*)::int as sample_count,
                    sum(gas_ppm) as sum_gas_ppm,
                    count(gas_ppm)::int as cnt_gas_ppm,
                    max(gas_ppm) as peak_gas_ppm,
                    sum(lpg_weight_kg) as sum_lpg_weight_kg,
                    count(lpg_weight_kg)::int as cnt_lpg_weight_kg,
                    sum(lpg_percent) as sum_lpg_percent,
                    count(lpg_percent)::int as cnt_lpg_percent,
                    sum(temperature) as sum_temperature,
                    count(temperature)::int as cnt_temperature,
                    sum(humidity) as sum_humidity,
                    count(humidity)::int as cnt_humidity,
                    (array_agg(gas_ppm order by effective_at desc, id desc) filter (where gas_ppm is not null))[1] as latest_gas_ppm,
                    (array_agg(lpg_weight_kg order by effective_at desc, id desc) filter (where lpg_weight_kg is not null))[1] as latest_lpg_weight_kg,
                    (array_agg(lpg_percent order by effective_at desc, id desc) filter (where lpg_percent is not null))[1] as latest_lpg_percent,
                    (array_agg(temperature order by effective_at desc, id desc) filter (where temperature is not null))[1] as latest_temperature,
                    (array_agg(humidity order by effective_at desc, id desc) filter (where humidity is not null))[1] as latest_humidity
                from parsed
                group by 1
                order by 1""",
            sql_params,
        ).fetchall()

    return aggregate_lpg_device_statistics(
        source_id=source_id,
        period=period,
        rows=rows,
        now_utc=now_utc,
    )


class LpgLabelUpdate(BaseModel):
    label: str = Field(..., min_length=1, max_length=120)


@router.patch("/branches/{branch_id}/lpg/{source_id}")
def update_lpg_node_label(
    branch_id: UUID,
    source_id: str,
    body: LpgLabelUpdate,
    user=Depends(_user),
):
    source_id = _validate_source_id(source_id)
    cleaned_label = " ".join(body.label.strip().split())
    if not cleaned_label:
        raise HTTPException(422, "Device name cannot be blank")
    if len(cleaned_label) > 120:
        raise HTTPException(422, "Device name must be 120 characters or fewer")

    with _database() as conn:
        member, _ = _authorize_lpg_access(
            conn,
            user["id"],
            branch_id,
            ("owner", "branch_manager", "lpg_maintenance"),
        )
        updated = conn.execute(
            """update public.devices
               set label = %s, updated_at = now()
               where branch_id = %s
                 and organization_id = %s
                 and source_id = %s
                 and status in ('active', 'maintenance')
                 and device_type = 'lpg_edge_node'
               returning gateway_id, source_id, label""",
            (cleaned_label, branch_id, member["organization_id"], source_id),
        ).fetchone()
        if not updated:
            raise HTTPException(404, "LPG node not found")
        if updated.get("gateway_id"):
            conn.execute(
                "update public.gateways set config_revision = config_revision + 1, updated_at = now() where id = %s",
                (updated["gateway_id"],),
            )

    return {"source_id": updated["source_id"], "label": updated["label"]}
