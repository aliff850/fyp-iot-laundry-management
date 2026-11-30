"""Protected branch recurring machine maintenance schedules on public.branches.maintenance_schedules."""

from datetime import date, datetime, timedelta, timezone
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from psycopg.types.json import Jsonb

from branches import _authorize_branch_access
from onboarding import _database, _user

router = APIRouter()

ALLOWED_SCHEDULE_ROLES = ("owner", "branch_manager", "machine_maintenance")
ALLOWED_INTERVAL_DAYS = (7, 14, 21, 28, 42, 56, 84)
BUSINESS_TIMEZONE = ZoneInfo("Asia/Kuala_Lumpur")


def format_interval_label(interval_days: int) -> str:
    if interval_days % 7 == 0:
        weeks = interval_days // 7
        return f"Every {weeks} week" if weeks == 1 else f"Every {weeks} weeks"
    return f"Every {interval_days} days"


class MaintenanceScheduleCreateRequest(BaseModel):
    start_date: date
    interval_days: int = Field(default=14)
    machine_source_ids: list[str] = Field(min_length=1, max_length=100)

    @field_validator("interval_days")
    @classmethod
    def _validate_interval(cls, value: int) -> int:
        if value not in ALLOWED_INTERVAL_DAYS:
            raise ValueError(
                f"Maintenance interval must be one of {ALLOWED_INTERVAL_DAYS} days"
            )
        return value

    @field_validator("machine_source_ids")
    @classmethod
    def _clean_machine_ids(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for item in value:
            source_id = item.strip()
            if not source_id:
                continue
            if len(source_id) > 100:
                raise ValueError("Machine ID exceeds maximum length")
            if source_id not in seen:
                seen.add(source_id)
                cleaned.append(source_id)
        if not cleaned:
            raise ValueError("Select at least one machine to schedule")
        return cleaned


def _today_business_date() -> date:
    return datetime.now(BUSINESS_TIMEZONE).date()


def advance_schedule_entries(
    raw: Any,
    today: date,
) -> tuple[list[dict[str, Any]], bool]:
    """Normalize stored recurring schedules and roll forward any passed due dates.

    Returns (normalized_entries, changed_flag).
    """
    if not isinstance(raw, list):
        return [], False

    changed = False
    merged_by_key: dict[tuple[str, int], dict[str, Any]] = {}

    for entry in raw:
        if not isinstance(entry, dict):
            changed = True
            continue
        raw_ids = entry.get("machine_source_ids")
        if not isinstance(raw_ids, list):
            changed = True
            continue

        cleaned_ids: list[str] = []
        seen_ids: set[str] = set()
        for item in raw_ids:
            if isinstance(item, str):
                sid = item.strip()
                if sid and sid not in seen_ids:
                    seen_ids.add(sid)
                    cleaned_ids.append(sid)
        if not cleaned_ids:
            changed = True
            continue

        raw_interval = entry.get("interval_days")
        if isinstance(raw_interval, int) and raw_interval in ALLOWED_INTERVAL_DAYS:
            interval_days = raw_interval
        else:
            interval_days = 14
            if raw_interval is not None:
                changed = True

        raw_next = entry.get("next_due_date") or entry.get("scheduled_date")
        raw_start = entry.get("start_date") or raw_next
        if not isinstance(raw_next, str) or not isinstance(raw_start, str):
            changed = True
            continue
        try:
            next_due = date.fromisoformat(raw_next)
            start_dt = date.fromisoformat(raw_start)
        except ValueError:
            changed = True
            continue

        if next_due < today:
            days_behind = (today - next_due).days
            steps = (days_behind + interval_days - 1) // interval_days
            next_due = next_due + timedelta(days=steps * interval_days)
            changed = True

        entry_id = entry.get("id")
        if not isinstance(entry_id, str) or not entry_id.strip():
            entry_id = str(uuid4())
            changed = True

        next_iso = next_due.isoformat()
        start_iso = start_dt.isoformat()
        key = (next_iso, interval_days)
        existing = merged_by_key.get(key)
        if existing:
            combined_ids = list(existing["machine_source_ids"])
            existing_set = set(combined_ids)
            for sid in cleaned_ids:
                if sid not in existing_set:
                    existing_set.add(sid)
                    combined_ids.append(sid)
            existing["machine_source_ids"] = combined_ids
            if start_iso < existing["start_date"]:
                existing["start_date"] = start_iso
            changed = True
        else:
            merged_by_key[key] = {
                "id": entry_id,
                "start_date": start_iso,
                "next_due_date": next_iso,
                "interval_days": interval_days,
                "machine_source_ids": cleaned_ids,
                "updated_at": entry.get("updated_at"),
            }

    ordered = [
        merged_by_key[k]
        for k in sorted(merged_by_key.keys(), key=lambda pair: (pair[0], pair[1]))
    ]
    return ordered, changed


def _branch_machine_lookup(
    conn,
    organization_id: UUID,
    branch_id: UUID,
) -> dict[str, dict[str, Any]]:
    rows = conn.execute(
        """select source_id, label, device_type
           from public.devices
           where organization_id = %s
             and branch_id = %s
             and status = 'active'
             and device_type in ('washer', 'dryer', 'washer_dryer')
           order by device_type, label, source_id""",
        (organization_id, branch_id),
    ).fetchall()
    return {
        row["source_id"]: {
            "source_id": row["source_id"],
            "label": row["label"],
            "type": row["device_type"],
        }
        for row in rows
    }


def _serialize_schedules(
    entries: list[dict[str, Any]],
    machines_by_id: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    serialized: list[dict[str, Any]] = []
    for entry in entries:
        machines = []
        for source_id in entry["machine_source_ids"]:
            device = machines_by_id.get(source_id)
            machines.append(
                device
                if device
                else {
                    "source_id": source_id,
                    "label": source_id,
                    "type": "washer",
                }
            )
        interval_days = int(entry["interval_days"])
        serialized.append(
            {
                "id": entry["id"],
                "start_date": entry["start_date"],
                "next_due_date": entry["next_due_date"],
                "scheduled_date": entry["next_due_date"],
                "interval_days": interval_days,
                "interval_label": format_interval_label(interval_days),
                "machine_source_ids": list(entry["machine_source_ids"]),
                "machines": machines,
                "updated_at": entry.get("updated_at"),
            }
        )
    return serialized


def persist_rolled_schedules(
    organization_id: UUID,
    branch_id: UUID,
    entries: list[dict[str, Any]],
) -> None:
    """Persist auto-advanced schedule dates back to public.branches.maintenance_schedules."""
    with _database() as conn:
        conn.execute(
            """update public.branches
               set maintenance_schedules = %s
               where id = %s and organization_id = %s""",
            (Jsonb(entries), branch_id, organization_id),
        )


@router.get("/branches/{branch_id}/maintenance-schedules")
def list_branch_maintenance_schedules(branch_id: UUID, user=Depends(_user)):
    today = _today_business_date()
    with _database(read_only=True) as conn:
        member, _ = _authorize_branch_access(
            conn, user["id"], branch_id, ALLOWED_SCHEDULE_ROLES
        )
        row = conn.execute(
            """select maintenance_schedules
               from public.branches
               where id = %s and organization_id = %s""",
            (branch_id, member["organization_id"]),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Branch not found")
        entries, changed = advance_schedule_entries(
            row.get("maintenance_schedules"), today
        )
        machines_by_id = _branch_machine_lookup(
            conn, member["organization_id"], branch_id
        )
        org_id = member["organization_id"]

    if changed:
        persist_rolled_schedules(org_id, branch_id, entries)

    return {"schedules": _serialize_schedules(entries, machines_by_id)}


@router.post("/branches/{branch_id}/maintenance-schedules", status_code=201)
def upsert_branch_maintenance_schedule(
    branch_id: UUID,
    body: MaintenanceScheduleCreateRequest,
    user=Depends(_user),
):
    today = _today_business_date()
    if body.start_date < today:
        raise HTTPException(422, "Starting date cannot be in the past")
    target_iso = body.start_date.isoformat()
    now_iso = datetime.now(timezone.utc).isoformat()

    with _database() as conn:
        member, _ = _authorize_branch_access(
            conn, user["id"], branch_id, ALLOWED_SCHEDULE_ROLES
        )
        row = conn.execute(
            """select maintenance_schedules
               from public.branches
               where id = %s and organization_id = %s
               for update""",
            (branch_id, member["organization_id"]),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Branch not found")

        machines_by_id = _branch_machine_lookup(
            conn, member["organization_id"], branch_id
        )
        unknown_ids = [
            sid for sid in body.machine_source_ids if sid not in machines_by_id
        ]
        if unknown_ids:
            raise HTTPException(
                422,
                f"Unknown or inactive branch machine(s): {', '.join(unknown_ids)}",
            )

        entries, _ = advance_schedule_entries(row.get("maintenance_schedules"), today)
        by_key: dict[tuple[str, int], dict[str, Any]] = {
            (entry["next_due_date"], int(entry["interval_days"])): entry
            for entry in entries
        }
        target_key = (target_iso, body.interval_days)
        existing = by_key.get(target_key)
        if existing:
            merged_ids = list(existing["machine_source_ids"])
            seen = set(merged_ids)
            for sid in body.machine_source_ids:
                if sid not in seen:
                    seen.add(sid)
                    merged_ids.append(sid)
            existing["machine_source_ids"] = merged_ids
            existing["updated_at"] = now_iso
            saved_id = existing["id"]
        else:
            saved_id = str(uuid4())
            by_key[target_key] = {
                "id": saved_id,
                "start_date": target_iso,
                "next_due_date": target_iso,
                "interval_days": body.interval_days,
                "machine_source_ids": list(body.machine_source_ids),
                "updated_at": now_iso,
            }

        updated_entries = [
            by_key[k]
            for k in sorted(by_key.keys(), key=lambda pair: (pair[0], pair[1]))
        ]

        conn.execute(
            """update public.branches
               set maintenance_schedules = %s
               where id = %s and organization_id = %s""",
            (Jsonb(updated_entries), branch_id, member["organization_id"]),
        )

    serialized = _serialize_schedules(updated_entries, machines_by_id)
    saved = next(item for item in serialized if item["id"] == saved_id)
    return {"schedule": saved, "schedules": serialized}


@router.delete("/branches/{branch_id}/maintenance-schedules/{schedule_id}")
def delete_branch_maintenance_schedule(
    branch_id: UUID,
    schedule_id: str,
    user=Depends(_user),
):
    today = _today_business_date()
    target = schedule_id.strip()

    with _database() as conn:
        member, _ = _authorize_branch_access(
            conn, user["id"], branch_id, ALLOWED_SCHEDULE_ROLES
        )
        row = conn.execute(
            """select maintenance_schedules
               from public.branches
               where id = %s and organization_id = %s
               for update""",
            (branch_id, member["organization_id"]),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Branch not found")

        entries, _ = advance_schedule_entries(row.get("maintenance_schedules"), today)
        remaining = [
            entry
            for entry in entries
            if entry["id"] != target and entry["next_due_date"] != target
        ]
        if len(remaining) == len(entries):
            raise HTTPException(404, "Maintenance schedule not found")

        conn.execute(
            """update public.branches
               set maintenance_schedules = %s
               where id = %s and organization_id = %s""",
            (Jsonb(remaining), branch_id, member["organization_id"]),
        )
        machines_by_id = _branch_machine_lookup(
            conn, member["organization_id"], branch_id
        )

    return {
        "deleted": True,
        "id": target,
        "schedules": _serialize_schedules(remaining, machines_by_id),
    }
