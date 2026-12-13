"""Durable edge/cloud incident tracking, clearance-gated resolution, and specialist task workflows.

Implements PRD IM-01..IM-03 and S-01, S-05, S-06, S-11:
- Edge incident transition ingestion (`POST /edge/incidents`) with replay/idempotency safety.
- Organization, branch, and specialist-domain isolation (`machine` vs `lpg`).
- Strictly clearance-gated resolution (`edge_condition_state == 'cleared'` + service note).
- Specialist assignment validation (same org + branch_assignments + matching specialty).
"""

from datetime import datetime, timezone
import logging
from typing import Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from branches import _membership
from edge import _gateway
from fault_catalog import explain_fault
from notifications import _resolve_branch_scope
from onboarding import _database, _user

router = APIRouter()
logger = logging.getLogger(__name__)

ALL_OPERATOR_ROLES = ("owner", "branch_manager", "machine_maintenance", "lpg_maintenance")
MANAGER_ROLES = ("owner", "branch_manager")


class EdgeIncidentTransition(BaseModel):
    transition_id: UUID
    source_id: str = Field(min_length=1, max_length=100)
    episode_id: UUID
    domain: Literal["machine", "lpg"]
    condition_key: str = Field(min_length=1, max_length=64)
    transition_type: Literal["opened", "escalated", "updated", "cleared"]
    severity: Literal["warning", "critical"]
    fault_code: str | None = Field(default=None, max_length=64)
    fault_name: str | None = Field(default=None, max_length=120)
    summary: str = Field(min_length=1, max_length=500)
    rule_version: str = Field(min_length=1, max_length=48)
    revision: int = Field(ge=1)
    evidence: dict[str, Any] = Field(default_factory=dict)
    occurred_at: datetime


class EdgeIncidentBatch(BaseModel):
    gateway_id: UUID
    transitions: list[EdgeIncidentTransition] = Field(min_length=1, max_length=50)


class IncidentAcknowledgeRequest(BaseModel):
    note: str | None = Field(default=None, max_length=500)


class IncidentResolveRequest(BaseModel):
    resolution_note: str = Field(min_length=3, max_length=1000)


class MaintenanceTaskCreateRequest(BaseModel):
    branch_id: UUID
    incident_id: UUID | None = None
    report_id: UUID | None = None
    domain: Literal["machine", "lpg"]
    title: str = Field(min_length=3, max_length=160)
    assigned_to_user_id: UUID
    service_notes: str | None = Field(default=None, max_length=1000)


class MaintenanceTaskUpdateRequest(BaseModel):
    status: Literal["assigned", "in_progress", "completed"] | None = None
    service_notes: str | None = Field(default=None, max_length=1000)


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _iso(value: datetime | None) -> str | None:
    dt = _utc(value)
    return dt.isoformat().replace("+00:00", "Z") if dt else None


def _allowed_domains_for_role(role: str, requested: str | None = None) -> list[str]:
    if role == "machine_maintenance":
        if requested == "lpg":
            raise HTTPException(403, "Machine maintenance specialists cannot access LPG incidents")
        return ["machine"]
    if role == "lpg_maintenance":
        if requested == "machine":
            raise HTTPException(403, "LPG maintenance specialists cannot access machine incidents")
        return ["lpg"]
    if requested in ("machine", "lpg"):
        return [requested]
    return ["machine", "lpg"]


def _authorize_scope(
    conn,
    user_id: UUID,
    *,
    requested_branch_id: UUID | None = None,
    requested_domain: str | None = None,
) -> tuple[dict[str, Any], list[UUID], list[str], dict[UUID, str]]:
    member = _membership(conn, user_id)
    if member["state"] != "active" or member["role"] not in ALL_OPERATOR_ROLES:
        raise HTTPException(403, "An active operator membership is required")
    domains = _allowed_domains_for_role(member["role"], requested_domain)
    _, branch_ids, branch_names = _resolve_branch_scope(
        conn, user_id, member["organization_id"], member["role"], requested_branch_id
    )
    return member, branch_ids, domains, branch_names


_RESOLVER_SELECT_SQL = """
    (select rp.full_name from public.profiles rp where rp.user_id = i.resolved_by) as resolved_by_name,
    coalesce(
      (select ie.actor_role
       from public.incident_events ie
       where ie.incident_id = i.id and ie.event_type = 'resolved'
       order by ie.occurred_at desc, ie.created_at desc
       limit 1),
      (select rm.role
       from public.memberships rm
       where rm.organization_id = i.organization_id and rm.user_id = i.resolved_by)
    ) as resolved_by_role"""


def _authorize_incident(
    conn,
    user_id: UUID,
    incident_id: UUID,
    *,
    for_update: bool = False,
) -> tuple[dict[str, Any], dict[str, Any]]:
    member = _membership(conn, user_id)
    if member["state"] != "active" or member["role"] not in ALL_OPERATOR_ROLES:
        raise HTTPException(403, "An active operator membership is required")

    lock_clause = " for update of i" if for_update else ""
    row = conn.execute(
        f"""select i.*, b.name as branch_name, {_RESOLVER_SELECT_SQL}
            from public.incidents i
            join public.branches b
              on b.id = i.branch_id and b.organization_id = i.organization_id
            where i.id = %s and i.organization_id = %s{lock_clause}""",
        (incident_id, member["organization_id"]),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Incident not found")

    if member["role"] != "owner":
        assigned = conn.execute(
            """select 1 from public.branch_assignments
               where branch_id=%s and organization_id=%s and user_id=%s""",
            (row["branch_id"], member["organization_id"], user_id),
        ).fetchone()
        if not assigned:
            raise HTTPException(403, "You are not assigned to this branch")

    _allowed_domains_for_role(member["role"], row["domain"])
    return member, row


def _insert_incident_event(
    conn,
    *,
    incident_id: UUID,
    organization_id: UUID,
    branch_id: UUID,
    event_type: str,
    actor_type: str,
    actor_user_id: UUID | None,
    actor_role: str | None,
    summary: str,
    metadata: dict[str, Any] | None = None,
    idempotency_key: str | None = None,
    occurred_at: datetime | None = None,
) -> None:
    occ = _utc(occurred_at) or datetime.now(timezone.utc)
    if idempotency_key:
        conn.execute(
            """insert into public.incident_events
               (incident_id, organization_id, branch_id, event_type, actor_type,
                actor_user_id, actor_role, summary, metadata, idempotency_key, occurred_at)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               on conflict (incident_id, idempotency_key) where idempotency_key is not null do nothing""",
            (
                incident_id,
                organization_id,
                branch_id,
                event_type,
                actor_type,
                actor_user_id,
                actor_role,
                summary,
                Jsonb(metadata or {}),
                idempotency_key,
                occ,
            ),
        )
    else:
        conn.execute(
            """insert into public.incident_events
               (incident_id, organization_id, branch_id, event_type, actor_type,
                actor_user_id, actor_role, summary, metadata, occurred_at)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (
                incident_id,
                organization_id,
                branch_id,
                event_type,
                actor_type,
                actor_user_id,
                actor_role,
                summary,
                Jsonb(metadata or {}),
                occ,
            ),
        )


def auto_resolve_machine_incident_from_log(
    conn,
    *,
    device_id: UUID,
    incident_id: UUID | None = None,
    occurred_at: datetime | None = None,
) -> dict[str, Any] | None:
    """Auto-resolve an open machine_fault incident once a completed repair log exists and the machine clears."""
    occ = _utc(occurred_at) or datetime.now(timezone.utc)
    clause = "i.id = %s" if incident_id else "i.device_id = %s"
    target_param = incident_id if incident_id else device_id
    match = conn.execute(
        f"""select i.id as incident_id, i.organization_id, i.branch_id,
                   ml.id as log_id, ml.reference_code as log_ref,
                   ml.performed_by_user_id, ml.performed_by_role,
                   ml.technician_name, ml.work_done
            from public.incidents i
            join public.machine_maintenance_logs ml
              on ml.incident_id = i.id and ml.outcome = 'completed'
            where {clause}
              and i.domain = 'machine'
              and i.condition_key = 'machine_fault'
              and i.workflow_state <> 'resolved'
            order by ml.created_at desc, i.opened_at desc
            limit 1
            for update of i""",
        (target_param,),
    ).fetchone()
    if not match:
        return None

    note = (match.get("work_done") or "Completed machine maintenance and returned unit to service.").strip()[:1000]
    actor_uid = match.get("performed_by_user_id")
    actor_role = match.get("performed_by_role")
    conn.execute(
        """update public.incidents
           set edge_condition_state = 'cleared',
               cleared_at = coalesce(cleared_at, %s),
               workflow_state = 'resolved',
               resolved_by = %s,
               resolved_at = %s,
               resolution_note = %s,
               acknowledged_by = coalesce(acknowledged_by, %s),
               acknowledged_at = coalesce(acknowledged_at, %s),
               updated_at = now()
           where id = %s""",
        (occ, actor_uid, occ, note, actor_uid, occ, match["incident_id"]),
    )
    _insert_incident_event(
        conn,
        incident_id=match["incident_id"],
        organization_id=match["organization_id"],
        branch_id=match["branch_id"],
        event_type="resolved",
        actor_type="operator",
        actor_user_id=actor_uid,
        actor_role=actor_role,
        summary=note,
        metadata={
            "edge_condition_state": "cleared",
            "auto_resolved_from_maintenance_log": True,
            "maintenance_log_id": str(match["log_id"]),
            "reference_code": match["log_ref"],
        },
        idempotency_key=f"auto-resolve:{match['log_id']}",
        occurred_at=occ,
    )
    return {
        "resolved": True,
        "incident_id": str(match["incident_id"]),
        "maintenance_log_id": str(match["log_id"]),
    }


def reconcile_cleared_machine_incident(
    *,
    device_id: UUID | None = None,
    incident_id: UUID | None = None,
) -> dict[str, Any] | None:
    """Reconcile an unresolved machine_fault incident when a completed repair log exists and hardware cleared."""
    if not device_id and not incident_id:
        return None
    clause = "i.id = %s" if incident_id else "i.device_id = %s"
    target_param = incident_id if incident_id else device_id
    with _database() as conn:
        cand = conn.execute(
            f"""select i.id as incident_id, i.device_id
                from public.incidents i
                join public.machine_maintenance_logs ml
                  on ml.incident_id = i.id and ml.outcome = 'completed'
                where {clause}
                  and i.domain = 'machine'
                  and i.condition_key = 'machine_fault'
                  and i.workflow_state <> 'resolved'
                  and (
                    i.edge_condition_state = 'cleared'
                    or exists (
                      select 1
                      from public.machine_commands mc
                      where mc.device_id = i.device_id
                        and mc.action = 'clear_fault'
                        and mc.status = 'succeeded'
                        and mc.issued_at >= i.opened_at
                        and coalesce(mc.result_at, mc.issued_at) >= ml.created_at - interval '5 seconds'
                    )
                  )
                order by ml.created_at desc, i.opened_at desc
                limit 1""",
            (target_param,),
        ).fetchone()
        if not isinstance(cand, dict) or not cand.get("incident_id") or not cand.get("device_id"):
            return None
        return auto_resolve_machine_incident_from_log(
            conn,
            device_id=cand["device_id"],
            incident_id=cand["incident_id"],
        )


def _incident_summary_item(row: dict[str, Any]) -> dict[str, Any]:
    diagnosis = explain_fault(
        row.get("fault_code"),
        domain=row["domain"],
        fault_name_hint=row.get("fault_name"),
    )
    return {
        "id": str(row["id"]),
        "reference_code": row["reference_code"],
        "branch_id": str(row["branch_id"]),
        "branch_name": row.get("branch_name") or "",
        "device_id": str(row["device_id"]),
        "source_id": row["source_id"],
        "asset_name": row["asset_name"],
        "domain": row["domain"],
        "condition_key": row["condition_key"],
        "severity": row["severity"],
        "edge_condition_state": row["edge_condition_state"],
        "workflow_state": row["workflow_state"],
        "fault_code": row.get("fault_code"),
        "fault_name": row.get("fault_name"),
        "summary": row["summary"],
        "rule_version": row["rule_version"],
        "revision": row["revision"],
        "opened_at": _iso(row.get("opened_at")),
        "last_sample_at": _iso(row.get("last_sample_at")),
        "cleared_at": _iso(row.get("cleared_at")),
        "acknowledged_at": _iso(row.get("acknowledged_at")),
        "resolved_at": _iso(row.get("resolved_at")),
        "resolved_by_name": row.get("resolved_by_name"),
        "resolved_by_role": row.get("resolved_by_role"),
        "resolution_note": row.get("resolution_note"),
        "evidence_snapshot": row.get("evidence_snapshot") if isinstance(row.get("evidence_snapshot"), dict) else {},
        "linked_reports_count": int(row.get("linked_reports_count") or 0),
        "open_tasks_count": int(row.get("open_tasks_count") or 0),
        "diagnosis": diagnosis,
    }


def load_branch_active_incidents(
    conn,
    organization_id: UUID,
    branch_id: UUID,
    *,
    domains: list[str] | tuple[str, ...] | None = None,
    limit: int = 20,
) -> list[dict[str, Any]]:
    """Return active or unresolved incidents for branch overview and banners."""
    clauses = [
        "organization_id = %s",
        "branch_id = %s",
        "(edge_condition_state = 'active' or workflow_state <> 'resolved')",
    ]
    params: list[Any] = [organization_id, branch_id]
    if domains:
        clauses.append("domain = any(%s)")
        params.append(list(domains))
    params.append(limit)
    rows = conn.execute(
        f"""select id, reference_code, asset_name, domain, condition_key, severity,
                   edge_condition_state, workflow_state, fault_code, fault_name,
                   summary, opened_at, count(*) over() as total_active_count
            from public.incidents
            where {' and '.join(clauses)}
            order by
              case when severity = 'critical' then 0 else 1 end,
              opened_at desc
            limit %s""",
        tuple(params),
    ).fetchall()
    items = []
    for row in rows:
        code_suffix = f" ({row['fault_code']})" if row.get("fault_code") else ""
        items.append(
            {
                "id": str(row["id"]),
                "reference_code": row["reference_code"],
                "asset_name": row["asset_name"],
                "domain": row.get("domain"),
                "fault_code": row.get("fault_code"),
                "fault_name": row.get("fault_name"),
                "severity": row["severity"],
                "title": f"{row['asset_name']}{code_suffix}",
                "description": row["summary"],
                "workflow_state": row["workflow_state"],
                "edge_condition_state": row["edge_condition_state"],
                "created_at": _iso(row.get("opened_at")) or "",
                "total_active_count": int(row.get("total_active_count") or len(rows)),
            }
        )
    return items


def load_branch_active_incidents_summary(
    conn,
    organization_id: UUID,
    branch_id: UUID,
    *,
    domains: list[str] | tuple[str, ...] | None = None,
    limit: int = 5,
) -> dict[str, Any]:
    """Return top active incidents plus the exact total unresolved count."""
    items = load_branch_active_incidents(
        conn,
        organization_id,
        branch_id,
        domains=domains,
        limit=limit,
    )
    total_count = int(items[0]["total_active_count"]) if items else 0
    return {
        "total_count": total_count,
        "incidents": [
            {k: v for k, v in item.items() if k != "total_active_count"}
            for item in items
        ],
    }


@router.post("/edge/incidents")
def ingest_edge_incidents(batch: EdgeIncidentBatch, gateway=Depends(_gateway)):
    if gateway["status"] != "active":
        raise HTTPException(403, "Gateway is not active")
    if batch.gateway_id != gateway["id"]:
        raise HTTPException(403, "Gateway identity mismatch")

    accepted_ids: list[str] = []
    rejected: list[dict[str, Any]] = []
    push_candidates: list[dict[str, Any]] = []

    with _database() as conn:
        device_rows = conn.execute(
            """select id, source_id, device_type, label, status
               from public.devices
               where gateway_id = %s and branch_id = %s and organization_id = %s
                 and status in ('active', 'maintenance')""",
            (gateway["id"], gateway["branch_id"], gateway["organization_id"]),
        ).fetchall()
        device_map = {row["source_id"]: row for row in device_rows}

        for tr in batch.transitions:
            dev = device_map.get(tr.source_id)
            if not dev:
                rejected.append(
                    {
                        "transition_id": str(tr.transition_id),
                        "reason": f"Unregistered or retired device '{tr.source_id}'",
                        "retryable": False,
                    }
                )
                continue

            expected_domain = "lpg" if dev["device_type"] == "lpg_edge_node" else "machine"
            if tr.domain != expected_domain:
                rejected.append(
                    {
                        "transition_id": str(tr.transition_id),
                        "reason": f"Mismatched incident domain '{tr.domain}' for device type '{dev['device_type']}'",
                        "retryable": False,
                    }
                )
                continue

            occ_utc = _utc(tr.occurred_at) or datetime.now(timezone.utc)
            tid_str = str(tr.transition_id)

            # Low LPG fuel level is a replacement reminder only, never a cloud incident.
            if tr.condition_key == "lpg_fuel":
                accepted_ids.append(tid_str)
                continue
            # Scale fault is an operator notification only; never open/update cloud incidents,
            # though allow legacy active rows to clear if already present.
            if tr.condition_key == "lpg_scale_fault" and tr.transition_type != "cleared":
                accepted_ids.append(tid_str)
                continue

            existing = conn.execute(
                """select * from public.incidents
                   where device_id = %s and edge_episode_id = %s
                   for update""",
                (dev["id"], tr.episode_id),
            ).fetchone()

            if not existing:
                active_row = conn.execute(
                    """select * from public.incidents
                       where device_id = %s and condition_key = %s
                         and edge_condition_state = 'active'
                       for update""",
                    (dev["id"], tr.condition_key),
                ).fetchone()
                if active_row:
                    prev_active_last = _utc(active_row.get("last_sample_at")) or _utc(active_row.get("opened_at"))
                    is_distinct_delayed_episode = (
                        tr.transition_type == "opened"
                        and active_row.get("edge_episode_id") != tr.episode_id
                        and prev_active_last is not None
                        and (occ_utc - prev_active_last) > timedelta(minutes=10)
                    )
                    if is_distinct_delayed_episode:
                        conn.execute(
                            """update public.incidents
                               set edge_condition_state = 'cleared',
                                   cleared_at = coalesce(cleared_at, last_sample_at, %s),
                                   updated_at = now()
                               where id = %s""",
                            (occ_utc, active_row["id"]),
                        )
                    else:
                        existing = active_row

            if existing:
                prev_last = _utc(existing.get("last_sample_at"))
                if prev_last and occ_utc < prev_last:
                    accepted_ids.append(tid_str)
                    continue
                if tr.revision <= int(existing["revision"]) and existing.get("edge_episode_id") == tr.episode_id:
                    already_logged = conn.execute(
                        "select 1 from public.incident_events where incident_id=%s and idempotency_key=%s",
                        (existing["id"], tid_str),
                    ).fetchone()
                    if already_logged:
                        accepted_ids.append(tid_str)
                        continue

                if existing["workflow_state"] == "resolved" and tr.transition_type != "cleared":
                    # Edge started a brand new occurrence after previous episode was resolved.
                    if existing.get("edge_episode_id") == tr.episode_id:
                        accepted_ids.append(tid_str)
                        continue

                if tr.transition_type == "cleared":
                    conn.execute(
                        """update public.incidents
                           set edge_condition_state = 'cleared',
                               cleared_at = coalesce(cleared_at, %s),
                               last_sample_at = greatest(last_sample_at, %s),
                               revision = greatest(revision, %s),
                               evidence_snapshot = %s,
                               updated_at = now()
                           where id = %s""",
                        (
                            occ_utc,
                            occ_utc,
                            tr.revision,
                            Jsonb(tr.evidence),
                            existing["id"],
                        ),
                    )
                    _insert_incident_event(
                        conn,
                        incident_id=existing["id"],
                        organization_id=gateway["organization_id"],
                        branch_id=gateway["branch_id"],
                        event_type="cleared",
                        actor_type="edge",
                        actor_user_id=None,
                        actor_role=None,
                        summary=tr.summary,
                        metadata=tr.evidence,
                        idempotency_key=tid_str,
                        occurred_at=occ_utc,
                    )
                    if tr.domain == "machine" and existing.get("workflow_state") != "resolved":
                        auto_resolve_machine_incident_from_log(
                            conn,
                            device_id=dev["id"],
                            incident_id=existing["id"],
                            occurred_at=occ_utc,
                        )
                    accepted_ids.append(tid_str)
                    continue

                conn.execute(
                    """update public.incidents
                       set edge_episode_id = %s,
                           severity = %s,
                           fault_code = coalesce(%s, fault_code),
                           fault_name = coalesce(%s, fault_name),
                           summary = %s,
                           edge_condition_state = 'active',
                           cleared_at = null,
                           last_sample_at = greatest(last_sample_at, %s),
                           revision = greatest(revision, %s),
                           evidence_snapshot = %s,
                           updated_at = now()
                       where id = %s""",
                    (
                        tr.episode_id,
                        tr.severity,
                        tr.fault_code,
                        tr.fault_name,
                        tr.summary,
                        occ_utc,
                        tr.revision,
                        Jsonb(tr.evidence),
                        existing["id"],
                    ),
                )
                _insert_incident_event(
                    conn,
                    incident_id=existing["id"],
                    organization_id=gateway["organization_id"],
                    branch_id=gateway["branch_id"],
                    event_type=tr.transition_type,
                    actor_type="edge",
                    actor_user_id=None,
                    actor_role=None,
                    summary=tr.summary,
                    metadata=tr.evidence,
                    idempotency_key=tid_str,
                    occurred_at=occ_utc,
                )
                if tr.transition_type == "escalated":
                    push_candidates.append(
                        {
                            "incident_id": existing["id"],
                            "device": dev,
                            "transition": tr,
                            "occurred_at": occ_utc,
                        }
                    )
                accepted_ids.append(tid_str)
                continue

            if tr.condition_key == "lpg_scale_fault":
                accepted_ids.append(tid_str)
                continue

            # Insert new durable episode
            ref_code = f"INC-{str(uuid4()).split('-')[0].upper()}"
            edge_state = "cleared" if tr.transition_type == "cleared" else "active"
            cleared_at = occ_utc if tr.transition_type == "cleared" else None
            inserted = conn.execute(
                """insert into public.incidents
                   (reference_code, organization_id, branch_id, device_id, gateway_id,
                    source_id, asset_name, domain, condition_key, severity,
                    edge_condition_state, workflow_state, fault_code, fault_name,
                    summary, rule_version, edge_episode_id, revision, evidence_snapshot,
                    opened_at, last_sample_at, cleared_at)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'open', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   returning id""",
                (
                    ref_code,
                    gateway["organization_id"],
                    gateway["branch_id"],
                    dev["id"],
                    gateway["id"],
                    tr.source_id,
                    dev["label"] or tr.source_id,
                    tr.domain,
                    tr.condition_key,
                    tr.severity,
                    edge_state,
                    tr.fault_code,
                    tr.fault_name,
                    tr.summary,
                    tr.rule_version,
                    tr.episode_id,
                    tr.revision,
                    Jsonb(tr.evidence),
                    occ_utc,
                    occ_utc,
                    cleared_at,
                ),
            ).fetchone()
            _insert_incident_event(
                conn,
                incident_id=inserted["id"],
                organization_id=gateway["organization_id"],
                branch_id=gateway["branch_id"],
                event_type=tr.transition_type,
                actor_type="edge",
                actor_user_id=None,
                actor_role=None,
                summary=tr.summary,
                metadata=tr.evidence,
                idempotency_key=tid_str,
                occurred_at=occ_utc,
            )
            if tr.transition_type in ("opened", "escalated"):
                push_candidates.append(
                    {
                        "incident_id": inserted["id"],
                        "device": dev,
                        "transition": tr,
                        "occurred_at": occ_utc,
                    }
                )
            accepted_ids.append(tid_str)

        if push_candidates:
            try:
                from push_notifications import _dispatch_alerts_for_device

                for item in push_candidates:
                    tr_obj: EdgeIncidentTransition = item["transition"]
                    dev_obj = item["device"]
                    _dispatch_alerts_for_device(
                        conn,
                        organization_id=gateway["organization_id"],
                        branch_id=gateway["branch_id"],
                        category=tr_obj.domain,
                        alerts=[
                            {
                                "device_id": str(dev_obj["id"]),
                                "source_id": tr_obj.source_id,
                                "incident_id": str(item["incident_id"]),
                                "kind": tr_obj.condition_key,
                                "severity": "negative" if tr_obj.severity == "critical" else "warning",
                                "title": f"{dev_obj['label'] or tr_obj.source_id} ({tr_obj.fault_code or tr_obj.condition_key})",
                                "detail": tr_obj.summary,
                                "occurred_at": _iso(item["occurred_at"]) or "",
                            }
                        ],
                    )
            except Exception as exc:
                logger.warning("Incident Web Push dispatch skipped (%s)", type(exc).__name__)

    return {"accepted_ids": accepted_ids, "rejected": rejected}


@router.get("/branches/{branch_id}/active-incidents-summary")
def get_branch_active_incidents_summary(
    branch_id: UUID,
    limit: int = Query(default=5, ge=1, le=20),
    user=Depends(_user),
):
    with _database(read_only=True) as conn:
        member, branch_ids, domains, _ = _authorize_scope(
            conn,
            user["id"],
            requested_branch_id=branch_id,
        )
        if branch_id not in branch_ids:
            return {"total_count": 0, "incidents": []}
        summary = load_branch_active_incidents_summary(
            conn,
            member["organization_id"],
            branch_id,
            domains=domains,
            limit=limit,
        )
    cleared_machine_ids = [
        UUID(item["id"])
        for item in summary.get("incidents", [])
        if item.get("domain") == "machine"
        and item.get("workflow_state") != "resolved"
        and item.get("edge_condition_state") == "cleared"
    ]
    if cleared_machine_ids:
        reconciled_any = False
        for inc_uuid in cleared_machine_ids:
            res = reconcile_cleared_machine_incident(incident_id=inc_uuid)
            if res and res.get("resolved"):
                reconciled_any = True
        if reconciled_any:
            with _database(read_only=True) as conn:
                return load_branch_active_incidents_summary(
                    conn,
                    member["organization_id"],
                    branch_id,
                    domains=domains,
                    limit=limit,
                )
    return summary


@router.get("/incidents")
def list_incidents(
    branch_id: UUID | None = Query(default=None),
    domain: Literal["machine", "lpg"] | None = Query(default=None),
    workflow_state: Literal["open", "acknowledged", "resolved"] | None = Query(default=None),
    edge_condition_state: Literal["active", "cleared"] | None = Query(default=None),
    active_only: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=200),
    user=Depends(_user),
):
    with _database(read_only=True) as conn:
        member, branch_ids, domains, _ = _authorize_scope(
            conn,
            user["id"],
            requested_branch_id=branch_id,
            requested_domain=domain,
        )
        if not branch_ids:
            return {"incidents": [], "total_count": 0}

        clauses = [
            "i.organization_id = %s",
            "i.branch_id = any(%s)",
            "i.domain = any(%s)",
        ]
        params: list[Any] = [member["organization_id"], branch_ids, domains]
        if active_only:
            clauses.append("(i.edge_condition_state = 'active' or i.workflow_state <> 'resolved')")
        if workflow_state:
            clauses.append("i.workflow_state = %s")
            params.append(workflow_state)
        if edge_condition_state:
            clauses.append("i.edge_condition_state = %s")
            params.append(edge_condition_state)
        params.append(limit)

        rows = conn.execute(
            f"""select i.*, b.name as branch_name, {_RESOLVER_SELECT_SQL},
                       (select count(*) from public.customer_reports cr where cr.linked_incident_id = i.id) as linked_reports_count,
                       (select count(*) from public.maintenance_tasks mt where mt.incident_id = i.id and mt.status <> 'completed') as open_tasks_count,
                       count(*) over() as total_matching_count
                from public.incidents i
                join public.branches b on b.id = i.branch_id and b.organization_id = i.organization_id
                where {' and '.join(clauses)}
                order by
                  case when i.workflow_state <> 'resolved' then 0 else 1 end,
                  case when i.severity = 'critical' then 0 else 1 end,
                  i.opened_at desc
                limit %s""",
            tuple(params),
        ).fetchall()

    cleared_machine_rows = [
        row["id"]
        for row in rows
        if isinstance(row, dict)
        and row.get("domain") == "machine"
        and row.get("workflow_state") != "resolved"
        and row.get("edge_condition_state") == "cleared"
    ]
    if cleared_machine_rows:
        reconciled_any = False
        for inc_uuid in cleared_machine_rows:
            res = reconcile_cleared_machine_incident(incident_id=inc_uuid)
            if res and res.get("resolved"):
                reconciled_any = True
        if reconciled_any:
            with _database(read_only=True) as conn:
                rows = conn.execute(
                    f"""select i.*, b.name as branch_name, {_RESOLVER_SELECT_SQL},
                               (select count(*) from public.customer_reports cr where cr.linked_incident_id = i.id) as linked_reports_count,
                               (select count(*) from public.maintenance_tasks mt where mt.incident_id = i.id and mt.status <> 'completed') as open_tasks_count,
                               count(*) over() as total_matching_count
                        from public.incidents i
                        join public.branches b on b.id = i.branch_id and b.organization_id = i.organization_id
                        where {' and '.join(clauses)}
                        order by
                          case when i.workflow_state <> 'resolved' then 0 else 1 end,
                          case when i.severity = 'critical' then 0 else 1 end,
                          i.opened_at desc
                        limit %s""",
                    tuple(params),
                ).fetchall()

    total_count = int(rows[0].get("total_matching_count") or len(rows)) if rows else 0
    return {"incidents": [_incident_summary_item(row) for row in rows], "total_count": total_count}


@router.get("/incidents/{incident_id}")
def get_incident_detail(incident_id: UUID, user=Depends(_user)):
    with _database(read_only=True) as conn:
        member, row = _authorize_incident(conn, user["id"], incident_id)
        if (
            isinstance(row, dict)
            and row.get("domain") == "machine"
            and row.get("workflow_state") != "resolved"
            and row.get("edge_condition_state") == "cleared"
        ):
            rec = reconcile_cleared_machine_incident(incident_id=incident_id)
            if rec and rec.get("resolved"):
                member, row = _authorize_incident(conn, user["id"], incident_id)

        events = conn.execute(
            """select e.id, e.event_type, e.actor_type, e.actor_user_id, e.actor_role,
                      e.summary, e.metadata, e.occurred_at, p.full_name as actor_name
               from public.incident_events e
               left join public.profiles p on p.user_id = e.actor_user_id
               where e.incident_id = %s
               order by e.occurred_at asc, e.created_at asc""",
            (incident_id,),
        ).fetchall()

        tasks = conn.execute(
            """select t.*, a.full_name as assignee_name, m.role as assignee_role,
                      ab.full_name as assigned_by_name
               from public.maintenance_tasks t
               left join public.profiles a on a.user_id = t.assigned_to_user_id
               left join public.memberships m on m.organization_id = t.organization_id and m.user_id = t.assigned_to_user_id
               left join public.profiles ab on ab.user_id = t.assigned_by_user_id
               where t.incident_id = %s and t.organization_id = %s
               order by t.created_at asc""",
            (incident_id, member["organization_id"]),
        ).fetchall()

        reports = conn.execute(
            """select id, reference_code, category, status, description, reporter_name,
                      contact_type, contact_value, created_at
               from public.customer_reports
               where linked_incident_id = %s and organization_id = %s
               order by created_at desc""",
            (incident_id, member["organization_id"]),
        ).fetchall()

        maint_logs = conn.execute(
            """select id, reference_code, branch_id, device_id, source_id, asset_name,
                      domain, log_kind, lpg_session_id,
                      incident_id, error_code, fault_name, technician_name,
                      performed_by_user_id, performed_by_role, work_done, outcome, created_at
               from public.machine_maintenance_logs
               where incident_id = %s and organization_id = %s
               order by created_at desc, id desc""",
            (incident_id, member["organization_id"]),
        ).fetchall()

        asset_state: dict[str, Any]
        now_utc = datetime.now(timezone.utc)
        if row["domain"] == "machine":
            ml = conn.execute(
                "select state_payload, cloud_seen_at from public.machine_latest where device_id = %s",
                (row["device_id"],),
            ).fetchone()
            ml_seen = _utc(ml.get("cloud_seen_at")) if ml else None
            ml_fresh = bool(ml_seen and (now_utc - ml_seen).total_seconds() <= 45)
            ml_payload = ml.get("state_payload") if (ml and ml_fresh and isinstance(ml.get("state_payload"), dict)) else {}
            asset_state = {
                "domain": "machine",
                "state": ml_payload.get("state") if ml_fresh else "offline",
                "freshness": "fresh" if ml_fresh else "stale" if ml_seen else "missing",
                "maintenance_mode": ml_fresh and ml_payload.get("state") == "maintenance",
                "fault_code": ml_payload.get("fault_code") if ml_fresh else None,
            }
        else:
            dev_status_row = conn.execute(
                "select status from public.devices where id = %s",
                (row["device_id"],),
            ).fetchone()
            lpg_sess = conn.execute(
                """select id, session_kind, started_by_label, service_note, started_at
                   from public.lpg_maintenance_sessions
                   where device_id = %s and status = 'active'
                   order by started_at desc
                   limit 1""",
                (row["device_id"],),
            ).fetchone()
            lpg_obs = conn.execute(
                "select quality, cloud_received_at from public.lpg_latest where device_id = %s",
                (row["device_id"],),
            ).fetchone()
            lpg_seen = _utc(lpg_obs.get("cloud_received_at")) if lpg_obs else None
            lpg_fresh = bool(lpg_seen and (now_utc - lpg_seen).total_seconds() <= 45)
            lpg_quality = lpg_obs.get("quality") if (lpg_obs and isinstance(lpg_obs.get("quality"), dict)) else {}
            maint_active = bool(
                lpg_sess
                or (dev_status_row and str(dev_status_row.get("status") or "").lower() == "maintenance")
                or (lpg_seen and (now_utc - lpg_seen).total_seconds() <= 120 and lpg_quality.get("maintenance_mode") is True)
            )
            asset_state = {
                "domain": "lpg",
                "state": "maintenance" if maint_active else "online" if lpg_fresh else "offline",
                "freshness": "fresh" if lpg_fresh else "stale" if lpg_seen else "missing",
                "maintenance_mode": maint_active,
                "session_kind": lpg_sess.get("session_kind") if lpg_sess else None,
            }

        eligible_assignees = []
        if member["role"] in MANAGER_ROLES:
            spec_role = "machine_maintenance" if row["domain"] == "machine" else "lpg_maintenance"
            assignees = conn.execute(
                """select m.user_id, p.full_name, m.role
                   from public.memberships m
                   join public.branch_assignments ba
                     on ba.organization_id = m.organization_id and ba.user_id = m.user_id
                   join public.profiles p on p.user_id = m.user_id
                   where m.organization_id = %s
                     and ba.branch_id = %s
                     and m.state = 'active'
                     and m.active = true
                     and m.role = %s
                   order by p.full_name asc""",
                (member["organization_id"], row["branch_id"], spec_role),
            ).fetchall()
            eligible_assignees = [
                {
                    "user_id": str(a["user_id"]),
                    "full_name": a["full_name"] or "Unnamed Specialist",
                    "role": a["role"],
                }
                for a in assignees
            ]

    is_specialist = member["role"] in ("machine_maintenance", "lpg_maintenance")
    item = _incident_summary_item(row)
    if item["workflow_state"] == "resolved" and (
        not item.get("resolved_by_name") or not item.get("resolved_by_role")
    ):
        resolved_event = next(
            (ev for ev in reversed(events) if ev.get("event_type") == "resolved"),
            None,
        )
        if resolved_event:
            item["resolved_by_name"] = item.get("resolved_by_name") or resolved_event.get("actor_name")
            item["resolved_by_role"] = item.get("resolved_by_role") or resolved_event.get("actor_role")
    item["evidence_snapshot"] = row.get("evidence_snapshot") or {}
    item["asset_state"] = asset_state
    item["maintenance_logs"] = [
        {
            "id": str(lg["id"]),
            "reference_code": lg["reference_code"],
            "branch_id": str(lg["branch_id"]),
            "device_id": str(lg["device_id"]),
            "source_id": lg["source_id"],
            "asset_name": lg["asset_name"],
            "domain": lg.get("domain") or row["domain"],
            "log_kind": lg.get("log_kind") or "maintenance",
            "lpg_session_id": str(lg["lpg_session_id"]) if lg.get("lpg_session_id") else None,
            "incident_id": str(lg["incident_id"]) if lg.get("incident_id") else None,
            "error_code": lg["error_code"],
            "fault_name": lg.get("fault_name"),
            "technician_name": lg["technician_name"],
            "performed_by_user_id": (
                str(lg["performed_by_user_id"]) if lg.get("performed_by_user_id") else None
            ),
            "performed_by_role": lg["performed_by_role"],
            "work_done": lg["work_done"],
            "outcome": lg["outcome"],
            "created_at": _iso(lg.get("created_at")),
        }
        for lg in maint_logs
    ]
    item["events"] = [
        {
            "id": str(ev["id"]),
            "event_type": ev["event_type"],
            "actor_type": ev["actor_type"],
            "actor_role": ev.get("actor_role"),
            "actor_name": ev.get("actor_name"),
            "summary": ev["summary"],
            "metadata": ev.get("metadata") or {},
            "occurred_at": _iso(ev["occurred_at"]),
        }
        for ev in events
    ]
    item["tasks"] = [_task_item(t) for t in tasks]
    item["linked_reports"] = [
        {
            "id": str(rep["id"]),
            "reference_code": rep["reference_code"],
            "category": rep["category"],
            "status": rep["status"],
            "description": rep["description"],
            "reporter_name": None if is_specialist else rep.get("reporter_name"),
            "contact_type": None if is_specialist else rep.get("contact_type"),
            "contact_value": None if is_specialist else rep.get("contact_value"),
            "created_at": _iso(rep.get("created_at")),
        }
        for rep in reports
    ]
    item["eligible_assignees"] = eligible_assignees
    return {"incident": item}


@router.post("/incidents/{incident_id}/acknowledge")
def acknowledge_incident(
    incident_id: UUID,
    body: IncidentAcknowledgeRequest | None = None,
    user=Depends(_user),
):
    with _database() as conn:
        member, row = _authorize_incident(conn, user["id"], incident_id, for_update=True)
        if row["workflow_state"] == "resolved":
            raise HTTPException(409, "Resolved incidents cannot be re-acknowledged")
        if row["workflow_state"] == "acknowledged":
            return {"incident": _incident_summary_item(row)}

        conn.execute(
            """update public.incidents
               set workflow_state = 'acknowledged',
                   acknowledged_by = %s,
                   acknowledged_at = now(),
                   updated_at = now()
               where id = %s""",
            (user["id"], incident_id),
        )
        note_text = body.note.strip() if body and body.note else None
        summary = f"Incident acknowledged{f': {note_text}' if note_text else ''}"
        _insert_incident_event(
            conn,
            incident_id=incident_id,
            organization_id=row["organization_id"],
            branch_id=row["branch_id"],
            event_type="acknowledged",
            actor_type="operator",
            actor_user_id=user["id"],
            actor_role=member["role"],
            summary=summary,
            metadata={"note": note_text} if note_text else {},
        )
        updated = conn.execute(
            f"""select i.*, b.name as branch_name, {_RESOLVER_SELECT_SQL}
                from public.incidents i
                join public.branches b on b.id = i.branch_id and b.organization_id = i.organization_id
                where i.id = %s""",
            (incident_id,),
        ).fetchone()
    return {"incident": _incident_summary_item(updated)}


@router.post("/incidents/{incident_id}/resolve")
def resolve_incident(
    incident_id: UUID,
    body: IncidentResolveRequest,
    user=Depends(_user),
):
    note = body.resolution_note.strip()
    if len(note) < 3:
        raise HTTPException(422, "Provide a meaningful resolution service note")

    with _database() as conn:
        member, row = _authorize_incident(conn, user["id"], incident_id, for_update=True)
        if row["workflow_state"] == "resolved":
            return {"incident": _incident_summary_item(row)}
        if row["edge_condition_state"] != "cleared":
            if row.get("domain") == "lpg" and (
                row.get("condition_key") in ("gas_concentration", "gas_leak")
                or str(row.get("fault_code") or "").upper().startswith("GAS_")
            ):
                raise HTTPException(
                    409,
                    "IMMINENT FIRE & EXPLOSION HAZARD: Elevated LPG gas is still above the danger threshold in the enclosed cylinder room — cannot mark resolved until readings safely clear",
                )
            raise HTTPException(
                409,
                "Cannot resolve incident while the physical edge condition is still active",
            )

        conn.execute(
            """update public.incidents
               set workflow_state = 'resolved',
                   resolved_by = %s,
                   resolved_at = now(),
                   resolution_note = %s,
                   acknowledged_by = coalesce(acknowledged_by, %s),
                   acknowledged_at = coalesce(acknowledged_at, now()),
                   updated_at = now()
               where id = %s""",
            (user["id"], note, user["id"], incident_id),
        )
        _insert_incident_event(
            conn,
            incident_id=incident_id,
            organization_id=row["organization_id"],
            branch_id=row["branch_id"],
            event_type="resolved",
            actor_type="operator",
            actor_user_id=user["id"],
            actor_role=member["role"],
            summary=note,
            metadata={"edge_condition_state": row["edge_condition_state"]},
        )
        updated = conn.execute(
            f"""select i.*, b.name as branch_name, {_RESOLVER_SELECT_SQL}
                from public.incidents i
                join public.branches b on b.id = i.branch_id and b.organization_id = i.organization_id
                where i.id = %s""",
            (incident_id,),
        ).fetchone()
    return {"incident": _incident_summary_item(updated)}


def _task_item(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "branch_id": str(row["branch_id"]),
        "incident_id": str(row["incident_id"]) if row.get("incident_id") else None,
        "report_id": str(row["report_id"]) if row.get("report_id") else None,
        "domain": row["domain"],
        "title": row["title"],
        "assigned_to_user_id": str(row["assigned_to_user_id"]),
        "assignee_name": row.get("assignee_name"),
        "assignee_role": row.get("assignee_role"),
        "assigned_by_user_id": str(row["assigned_by_user_id"]),
        "assigned_by_name": row.get("assigned_by_name"),
        "status": row["status"],
        "service_notes": row.get("service_notes"),
        "created_at": _iso(row.get("created_at")),
        "updated_at": _iso(row.get("updated_at")),
        "completed_at": _iso(row.get("completed_at")),
    }


@router.get("/maintenance-tasks")
def list_maintenance_tasks(
    branch_id: UUID | None = Query(default=None),
    incident_id: UUID | None = Query(default=None),
    domain: Literal["machine", "lpg"] | None = Query(default=None),
    user=Depends(_user),
):
    with _database(read_only=True) as conn:
        member, branch_ids, domains, _ = _authorize_scope(
            conn,
            user["id"],
            requested_branch_id=branch_id,
            requested_domain=domain,
        )
        if not branch_ids:
            return {"tasks": []}

        clauses = [
            "t.organization_id = %s",
            "t.branch_id = any(%s)",
            "t.domain = any(%s)",
        ]
        params: list[Any] = [member["organization_id"], branch_ids, domains]
        if incident_id:
            clauses.append("t.incident_id = %s")
            params.append(incident_id)
        rows = conn.execute(
            f"""select t.*, a.full_name as assignee_name, m.role as assignee_role,
                       ab.full_name as assigned_by_name
                from public.maintenance_tasks t
                left join public.profiles a on a.user_id = t.assigned_to_user_id
                left join public.memberships m on m.organization_id = t.organization_id and m.user_id = t.assigned_to_user_id
                left join public.profiles ab on ab.user_id = t.assigned_by_user_id
                where {' and '.join(clauses)}
                order by t.updated_at desc""",
            tuple(params),
        ).fetchall()
    return {"tasks": [_task_item(r) for r in rows]}


@router.post("/maintenance-tasks", status_code=201)
def create_maintenance_task(body: MaintenanceTaskCreateRequest, user=Depends(_user)):
    if body.incident_id is None and body.report_id is None:
        raise HTTPException(422, "Task must reference an incident or customer report")
    title = body.title.strip()
    if len(title) < 3:
        raise HTTPException(422, "Provide a concise task title")

    with _database() as conn:
        member, branch_ids, _, _ = _authorize_scope(
            conn, user["id"], requested_branch_id=body.branch_id
        )
        if member["role"] not in MANAGER_ROLES:
            raise HTTPException(403, "Only owners and assigned branch managers can assign maintenance tasks")
        if body.branch_id not in branch_ids:
            raise HTTPException(403, "You are not assigned to this branch")

        if body.incident_id:
            inc = conn.execute(
                """select id, branch_id, organization_id, domain
                   from public.incidents where id=%s and organization_id=%s""",
                (body.incident_id, member["organization_id"]),
            ).fetchone()
            if not inc or inc["branch_id"] != body.branch_id or inc["domain"] != body.domain:
                raise HTTPException(404, "Target incident not found for branch/domain")

        required_role = "machine_maintenance" if body.domain == "machine" else "lpg_maintenance"
        assignee = conn.execute(
            """select m.user_id, m.role, m.state, m.active, p.full_name
               from public.memberships m
               join public.branch_assignments ba
                 on ba.organization_id = m.organization_id and ba.user_id = m.user_id
               left join public.profiles p on p.user_id = m.user_id
               where m.organization_id = %s
                 and ba.branch_id = %s
                 and m.user_id = %s""",
            (member["organization_id"], body.branch_id, body.assigned_to_user_id),
        ).fetchone()
        if not assignee or assignee["state"] != "active" or not assignee["active"]:
            raise HTTPException(422, "Assignee must be an active specialist assigned to this branch")
        if assignee["role"] != required_role:
            raise HTTPException(422, f"Assignee must hold the {required_role} specialty")

        notes = body.service_notes.strip() if body.service_notes and body.service_notes.strip() else None
        inserted = conn.execute(
            """insert into public.maintenance_tasks
               (organization_id, branch_id, incident_id, report_id, domain, title,
                assigned_to_user_id, assigned_by_user_id, status, service_notes)
               values (%s, %s, %s, %s, %s, %s, %s, %s, 'assigned', %s)
               returning *""",
            (
                member["organization_id"],
                body.branch_id,
                body.incident_id,
                body.report_id,
                body.domain,
                title,
                body.assigned_to_user_id,
                user["id"],
                notes,
            ),
        ).fetchone()

        if body.incident_id:
            assignee_label = assignee.get("full_name") or str(body.assigned_to_user_id)
            _insert_incident_event(
                conn,
                incident_id=body.incident_id,
                organization_id=member["organization_id"],
                branch_id=body.branch_id,
                event_type="assigned",
                actor_type="operator",
                actor_user_id=user["id"],
                actor_role=member["role"],
                summary=f"Assigned '{title}' to {assignee_label}",
                metadata={"task_id": str(inserted["id"]), "assigned_to_user_id": str(body.assigned_to_user_id)},
            )

        task_row = conn.execute(
            """select t.*, a.full_name as assignee_name, m.role as assignee_role,
                      ab.full_name as assigned_by_name
               from public.maintenance_tasks t
               left join public.profiles a on a.user_id = t.assigned_to_user_id
               left join public.memberships m on m.organization_id = t.organization_id and m.user_id = t.assigned_to_user_id
               left join public.profiles ab on ab.user_id = t.assigned_by_user_id
               where t.id = %s""",
            (inserted["id"],),
        ).fetchone()
    return {"task": _task_item(task_row)}


@router.patch("/maintenance-tasks/{task_id}")
def update_maintenance_task(
    task_id: UUID,
    body: MaintenanceTaskUpdateRequest,
    user=Depends(_user),
):
    with _database() as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active" or member["role"] not in ALL_OPERATOR_ROLES:
            raise HTTPException(403, "An active operator membership is required")

        task = conn.execute(
            """select * from public.maintenance_tasks
               where id = %s and organization_id = %s
               for update""",
            (task_id, member["organization_id"]),
        ).fetchone()
        if not task:
            raise HTTPException(404, "Maintenance task not found")

        is_assignee = task["assigned_to_user_id"] == user["id"]
        if not is_assignee:
            if member["role"] not in MANAGER_ROLES:
                raise HTTPException(403, "Only the assigned specialist or branch manager/owner can update this task")
            if member["role"] != "owner":
                assigned_branch = conn.execute(
                    """select 1 from public.branch_assignments
                       where branch_id=%s and organization_id=%s and user_id=%s""",
                    (task["branch_id"], member["organization_id"], user["id"]),
                ).fetchone()
                if not assigned_branch:
                    raise HTTPException(403, "You are not assigned to this branch")

        next_status = body.status or task["status"]
        next_notes = (
            body.service_notes.strip()
            if body.service_notes is not None
            else task.get("service_notes")
        )
        completed_at = (
            task.get("completed_at") or datetime.now(timezone.utc)
            if next_status == "completed"
            else None
        )
        conn.execute(
            """update public.maintenance_tasks
               set status = %s,
                   service_notes = %s,
                   completed_at = %s,
                   updated_at = now()
               where id = %s""",
            (next_status, next_notes, completed_at, task_id),
        )
        if task.get("incident_id"):
            note_part = f" — {next_notes}" if next_notes else ""
            _insert_incident_event(
                conn,
                incident_id=task["incident_id"],
                organization_id=task["organization_id"],
                branch_id=task["branch_id"],
                event_type="task_updated",
                actor_type="operator",
                actor_user_id=user["id"],
                actor_role=member["role"],
                summary=f"Task status '{next_status}'{note_part}",
                metadata={"task_id": str(task_id), "status": next_status},
            )
        updated = conn.execute(
            """select t.*, a.full_name as assignee_name, m.role as assignee_role,
                      ab.full_name as assigned_by_name
               from public.maintenance_tasks t
               left join public.profiles a on a.user_id = t.assigned_to_user_id
               left join public.memberships m on m.organization_id = t.organization_id and m.user_id = t.assigned_to_user_id
               left join public.profiles ab on ab.user_id = t.assigned_by_user_id
               where t.id = %s""",
            (task_id,),
        ).fetchone()
    return {"task": _task_item(updated)}
