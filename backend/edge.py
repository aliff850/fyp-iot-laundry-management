"""Edge Gateway ingestion, discovery, and pairing claim endpoints."""

import hashlib
import json
import logging
import re
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from psycopg.types.json import Jsonb

from onboarding import _database

router = APIRouter(prefix="/edge", tags=["edge"])
logger = logging.getLogger(__name__)
_MACHINE_DEVICE_TYPES = frozenset({"washer", "dryer", "washer_dryer"})
_SOURCE_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
_LAST_TELEMETRY_PRUNE_AT: datetime | None = None
_DEFAULT_DATABASE = _database
_GATEWAY_AUTH_CACHE_TTL_SECONDS = 30.0
_GATEWAY_AUTH_CACHE_MAX = 256
_GATEWAY_AUTH_CACHE_LOCK = threading.Lock()
_GATEWAY_AUTH_CACHE: dict[str, tuple[float, dict]] = {}


def invalidate_gateway_auth_cache(gateway_id: UUID | str | None = None, branch_id: UUID | str | None = None) -> None:
    """Evict cached gateway auth rows after revoke, replacement, activation, or config revision changes."""
    with _GATEWAY_AUTH_CACHE_LOCK:
        if gateway_id is None and branch_id is None:
            _GATEWAY_AUTH_CACHE.clear()
            return
        gw_str = str(gateway_id) if gateway_id is not None else None
        br_str = str(branch_id) if branch_id is not None else None
        stale_keys = [
            key
            for key, (_ts, row) in _GATEWAY_AUTH_CACHE.items()
            if (gw_str is not None and str(row.get("id")) == gw_str)
            or (br_str is not None and str(row.get("branch_id")) == br_str)
        ]
        for key in stale_keys:
            _GATEWAY_AUTH_CACHE.pop(key, None)


def _effective_observation_time(
    source_recorded_at: Optional[datetime],
    gateway_receipt_at: datetime,
    quality: Optional[Dict[str, Any]],
) -> datetime:
    gw_dt = gateway_receipt_at if gateway_receipt_at.tzinfo else gateway_receipt_at.replace(tzinfo=timezone.utc)
    stq = str((quality or {}).get("source_time_quality") or "")
    if stq in ("device_reported", "assumed_utc") and source_recorded_at is not None:
        src_dt = source_recorded_at if source_recorded_at.tzinfo else source_recorded_at.replace(tzinfo=timezone.utc)
        if src_dt <= gw_dt + timedelta(seconds=60):
            return min(src_dt, gw_dt)
    return gw_dt


def _hash_token(raw: str) -> str:
    return hashlib.sha256(raw.strip().encode("utf-8")).hexdigest()


def _gateway(authorization: Optional[str] = Header(None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing or invalid gateway authorization header")
    token = authorization.split("Bearer ", 1)[1].strip()
    verifier = _hash_token(token)
    use_cache = _database is _DEFAULT_DATABASE

    if use_cache:
        now_m = time.monotonic()
        with _GATEWAY_AUTH_CACHE_LOCK:
            cached = _GATEWAY_AUTH_CACHE.get(verifier)
            if cached and (now_m - cached[0]) < _GATEWAY_AUTH_CACHE_TTL_SECONDS:
                gw = dict(cached[1])
                if gw["organization_state"] != "active":
                    raise HTTPException(status.HTTP_403_FORBIDDEN, "Gateway organization is inactive")
                return gw

    with _database(read_only=True) as conn:
        gw = conn.execute(
            """select g.id, g.organization_id, g.branch_id, g.status, g.label,
                      g.config_revision, g.last_contact_at, g.last_sync_at,
                      o.state as organization_state
               from public.gateways g
               join public.organizations o on o.id = g.organization_id
               where g.credential_verifier=%s""",
            (verifier,),
        ).fetchone()

    if not gw:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid gateway credentials")
    if use_cache:
        with _GATEWAY_AUTH_CACHE_LOCK:
            if len(_GATEWAY_AUTH_CACHE) >= _GATEWAY_AUTH_CACHE_MAX:
                _GATEWAY_AUTH_CACHE.clear()
            _GATEWAY_AUTH_CACHE[verifier] = (time.monotonic(), dict(gw))
    if gw["organization_state"] != "active":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Gateway organization is inactive")
    return gw


# ==========================================
# Schemas
# ==========================================

class EdgeClaimRequest(BaseModel):
    code: str = Field(min_length=8, max_length=24)
    gateway_id: UUID
    credential: str = Field(min_length=32, max_length=128)
    label: Optional[str] = "Pi 5 Gateway"
    firmware_version: Optional[str] = None


class EdgeClaimResponse(BaseModel):
    claim_id: UUID
    gateway_id: UUID
    organization_id: UUID
    branch_id: UUID
    status: str
    verification_fingerprint: str
    confirmation_expires_at: str


class DiscoveryCandidate(BaseModel):
    candidate_id: UUID
    source_id: str = Field(min_length=1, max_length=100)
    proposed_type: Optional[str] = None
    evidence_quality: Dict[str, Any] = Field(default_factory=dict)
    first_seen_at: Optional[datetime] = None
    last_seen_at: Optional[datetime] = None


class EdgeDiscoveriesBatch(BaseModel):
    candidates: List[DiscoveryCandidate]


class EdgeTelemetryRecord(BaseModel):
    record_id: UUID
    edge_id: int
    source_id: str
    device_id: Optional[str] = None
    source_kind: Optional[str] = "physical"
    boot_id: Optional[str] = None
    sequence: Optional[int] = None
    gateway_receipt_at: datetime
    source_recorded_at: Optional[datetime] = None
    payload: Dict[str, Any]
    quality: Dict[str, Any] = Field(default_factory=dict)


class EdgeSyncBatch(BaseModel):
    schema_version: int = 1
    gateway_id: UUID
    batch_id: UUID
    heartbeat: bool = False
    records: List[EdgeTelemetryRecord] = Field(default_factory=list)


class EdgeLpgPresenceItem(BaseModel):
    record_id: UUID
    source_id: str = Field(min_length=1, max_length=100)
    source_kind: Optional[str] = "physical"
    boot_id: Optional[str] = None
    sequence: Optional[int] = None
    gateway_receipt_at: datetime
    source_recorded_at: Optional[datetime] = None
    payload: Dict[str, Any]
    quality: Dict[str, Any] = Field(default_factory=dict)


class EdgeLpgPresenceBatch(BaseModel):
    gateway_id: UUID
    nodes: List[EdgeLpgPresenceItem] = Field(default_factory=list, max_length=25)


class EdgeCommissionedDevice(BaseModel):
    source_id: str = Field(min_length=1, max_length=100)
    device_type: Literal["washer", "dryer", "washer_dryer", "lpg_edge_node"]
    source_kind: Literal["physical", "simulated", "vendor"] = "physical"
    label: str = Field(min_length=1, max_length=120)
    capacity_kg: Optional[float] = Field(default=None, ge=0.1, le=500.0)
    capabilities: Dict[str, Any] = Field(default_factory=dict)


class EdgeDevicesSyncRequest(BaseModel):
    devices: List[EdgeCommissionedDevice] = Field(default_factory=list, max_length=50)


class EdgePollRequest(BaseModel):
    alert_settings_digest: Optional[str] = Field(default=None, max_length=64)
    config_revision: Optional[int] = Field(default=None, ge=0)


def _limit_claim_attempts(request: Request) -> None:
    """Database-backed limit for unauthenticated pairing-code guesses."""
    address = request.client.host if request.client else "unknown"
    client_key = hashlib.sha256(address.encode("utf-8")).hexdigest()
    with _database() as conn:
        row = conn.execute(
            """insert into public.gateway_claim_attempts
               (client_key, attempts, window_started_at, last_attempt_at)
               values (%s, 1, now(), now())
               on conflict (client_key) do update set
                 attempts = case when gateway_claim_attempts.window_started_at < now() - interval '15 minutes'
                                 then 1 else gateway_claim_attempts.attempts + 1 end,
                 window_started_at = case when gateway_claim_attempts.window_started_at < now() - interval '15 minutes'
                                          then now() else gateway_claim_attempts.window_started_at end,
                 last_attempt_at = now()
               returning attempts""",
            (client_key,),
        ).fetchone()
    if row["attempts"] > 10:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many pairing attempts")


# ==========================================
# Endpoints
# ==========================================

@router.post("/claim", status_code=200, response_model=EdgeClaimResponse,
             dependencies=[Depends(_limit_claim_attempts)])
def redeem_pairing_claim(payload: EdgeClaimRequest):
    code_normalized = payload.code.replace("-", "").strip().upper()
    code_hash = _hash_token(code_normalized)
    cred_verifier = _hash_token(payload.credential)

    with _database() as conn:
        # Lock claim by code hash
        conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 2))", (code_hash,))

        claim = conn.execute(
            "select * from public.gateway_claims where code_hash=%s",
            (code_hash,),
        ).fetchone()

        if not claim:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Invalid pairing code")

        now = datetime.now(timezone.utc)

        # Handle idempotent retry by the same gateway
        if claim["status"] == "redeemed_pending":
            if claim["gateway_id"] == payload.gateway_id:
                existing_credential = conn.execute(
                    "select credential_verifier from public.gateways where id=%s",
                    (payload.gateway_id,),
                ).fetchone()
                if not existing_credential or existing_credential["credential_verifier"] != cred_verifier:
                    raise HTTPException(status.HTTP_409_CONFLICT, "Gateway credential changed during claim retry")
                return {
                    "claim_id": claim["id"],
                    "gateway_id": payload.gateway_id,
                    "organization_id": claim["organization_id"],
                    "branch_id": claim["branch_id"],
                    "status": "awaiting_confirmation",
                    "verification_fingerprint": claim["verification_fingerprint"],
                    "confirmation_expires_at": claim["confirmation_expires_at"].isoformat() if hasattr(claim["confirmation_expires_at"], "isoformat") else str(claim["confirmation_expires_at"]),
                }
            raise HTTPException(status.HTTP_409_CONFLICT, "Pairing code has already been claimed by another gateway")

        if claim["status"] != "issued":
            raise HTTPException(status.HTTP_410_GONE, f"Pairing code is no longer valid (status: {claim['status']})")

        if claim["failed_attempts"] >= 5:
            conn.execute("update public.gateway_claims set status='expired', updated_at=now() where id=%s", (claim["id"],))
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many failed attempts. Code invalidated.")

        if claim["expires_at"] <= now:
            conn.execute("update public.gateway_claims set status='expired', updated_at=now() where id=%s", (claim["id"],))
            raise HTTPException(status.HTTP_410_GONE, "Pairing code has expired")

        # Check existing gateway identity
        existing_gw = conn.execute(
            "select id, branch_id, status from public.gateways where id=%s",
            (payload.gateway_id,),
        ).fetchone()

        if existing_gw:
            if existing_gw["branch_id"] != claim["branch_id"] or existing_gw["status"] == "active":
                raise HTTPException(status.HTTP_409_CONFLICT, "Gateway identity conflict")
            # Update credentials for the pending gateway
            conn.execute(
                """update public.gateways
                   set credential_verifier=%s, label=%s, firmware_version=%s, status='awaiting_confirmation', updated_at=now()
                   where id=%s""",
                (cred_verifier, payload.label or "Pi 5 Gateway", payload.firmware_version, payload.gateway_id),
            )
        else:
            conn.execute(
                """insert into public.gateways
                   (id, organization_id, branch_id, credential_verifier, status, label, firmware_version)
                   values (%s, %s, %s, %s, 'awaiting_confirmation', %s, %s)""",
                (payload.gateway_id, claim["organization_id"], claim["branch_id"], cred_verifier, payload.label or "Pi 5 Gateway", payload.firmware_version),
            )

        # Generate verification fingerprint: SPIN-XXXX
        fingerprint = f"SPIN-{secrets.token_hex(2).upper()}"
        conf_expiry = now + timedelta(minutes=10)

        conn.execute(
            """update public.gateway_claims
               set status='redeemed_pending', gateway_id=%s, verification_fingerprint=%s,
                   confirmation_expires_at=%s, updated_at=now()
               where id=%s""",
            (payload.gateway_id, fingerprint, conf_expiry, claim["id"]),
        )

    return {
        "claim_id": claim["id"],
        "gateway_id": payload.gateway_id,
        "organization_id": claim["organization_id"],
        "branch_id": claim["branch_id"],
        "status": "awaiting_confirmation",
        "verification_fingerprint": fingerprint,
        "confirmation_expires_at": conf_expiry.isoformat(),
    }


@router.get("/claim-status")
def get_gateway_claim_status(gw=Depends(_gateway)):
    with _database(read_only=True) as conn:
        claim = conn.execute(
            """select verification_fingerprint, confirmation_expires_at, status
               from public.gateway_claims
               where gateway_id=%s
               order by created_at desc limit 1""",
            (gw["id"],),
        ).fetchone()

    claim_expired = bool(
        claim and claim["status"] == "redeemed_pending"
        and claim["confirmation_expires_at"]
        and claim["confirmation_expires_at"] <= datetime.now(timezone.utc)
    )
    return {
        "gateway_id": str(gw["id"]),
        "status": "expired" if claim_expired else gw["status"],
        "organization_id": str(gw["organization_id"]),
        "branch_id": str(gw["branch_id"]),
        "config_revision": gw["config_revision"],
        "verification_fingerprint": claim["verification_fingerprint"] if claim else None,
        "confirmation_expires_at": claim["confirmation_expires_at"].isoformat() if claim and claim["confirmation_expires_at"] and hasattr(claim["confirmation_expires_at"], "isoformat") else (str(claim["confirmation_expires_at"]) if claim and claim["confirmation_expires_at"] else None),
    }


@router.get("/config")
def get_gateway_configuration(gw=Depends(_gateway)):
    if gw["status"] != "active":
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"Gateway is not active (current status: {gw['status']})")

    with _database() as conn:
        conn.execute(
            """update public.gateways
               set last_contact_at=now()
               where id=%s
                 and (last_contact_at is null or last_contact_at < now() - interval '15 seconds')""",
            (gw["id"],),
        )

        rows = conn.execute(
            """select id, source_id, device_type, source_kind, label, status, capacity_kg, capabilities
               from public.devices
               where gateway_id=%s and status in ('active', 'maintenance')
               order by label, id""",
            (gw["id"],),
        ).fetchall()

    return {
        "gateway_id": str(gw["id"]),
        "branch_id": str(gw["branch_id"]),
        "config_revision": gw["config_revision"],
        "devices": [
            {
                "id": str(r["id"]),
                "source_id": r["source_id"],
                "device_type": r["device_type"],
                "source_kind": r["source_kind"],
                "label": r["label"],
                "status": r["status"],
                "capacity_kg": float(r["capacity_kg"]) if r["capacity_kg"] is not None else None,
                "capabilities": r["capabilities"] or {},
            }
            for r in rows
        ],
    }


def _resolve_gateway_approver(conn, gw: dict) -> Any:
    claim_row = conn.execute(
        """select confirmed_by
           from public.gateway_claims
           where gateway_id=%s
             and status='confirmed'
             and confirmed_by is not null
           order by updated_at desc
           limit 1""",
        (gw["id"],),
    ).fetchone()
    if claim_row and claim_row.get("confirmed_by"):
        return claim_row["confirmed_by"]
    owner_row = conn.execute(
        """select user_id
           from public.memberships
           where organization_id=%s
             and role='owner'
             and state='active'
             and active=true
           order by created_at asc
           limit 1""",
        (gw["organization_id"],),
    ).fetchone()
    if owner_row and owner_row.get("user_id"):
        return owner_row["user_id"]
    return None


@router.post("/devices/sync")
def sync_local_commissioned_devices(body: EdgeDevicesSyncRequest, gw=Depends(_gateway)):
    """Idempotently register Pi-locally-commissioned devices onto the active paired branch."""
    if gw["status"] != "active":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"Gateway is not active (current status: {gw['status']})",
        )

    synced: List[Dict[str, Any]] = []
    rejected: List[Dict[str, Any]] = []
    seen_sources: set[str] = set()
    config_revision = int(gw.get("config_revision") or 1)

    with _database() as conn:
        conn.execute(
            """update public.gateways
               set last_contact_at=now()
               where id=%s
                 and (last_contact_at is null or last_contact_at < now() - interval '15 seconds')""",
            (gw["id"],),
        )
        if not body.devices:
            return {"devices": [], "rejected": [], "config_revision": config_revision}

        approved_by = _resolve_gateway_approver(conn, gw)
        if not approved_by:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "Unable to resolve an active branch owner to attribute commissioned devices",
            )

        conn.execute(
            "select pg_advisory_xact_lock(hashtextextended(%s, 1))",
            (str(gw["branch_id"]),),
        )

        mutated = False
        for item in body.devices:
            src = item.source_id.strip()
            if not _SOURCE_ID_PATTERN.fullmatch(src):
                rejected.append({"source_id": src, "reason": "Invalid source identity", "retryable": False})
                continue
            if src in seen_sources:
                continue
            seen_sources.add(src)

            cleaned_label = " ".join(item.label.strip().split())
            if not cleaned_label:
                rejected.append({"source_id": src, "reason": "Device label cannot be blank", "retryable": False})
                continue
            cleaned_label = cleaned_label[:120]

            existing = conn.execute(
                """select d.id, d.gateway_id, d.source_id, d.device_type, d.source_kind,
                          d.label, d.status, d.capacity_kg, d.capabilities,
                          g.status as gateway_status
                   from public.devices d
                   join public.gateways g on g.id = d.gateway_id
                   where d.branch_id=%s
                     and d.source_id=%s
                     and d.status in ('active', 'maintenance')
                   for update of d""",
                (gw["branch_id"], src),
            ).fetchone()

            inherited_caps: Dict[str, Any] = {}
            if existing:
                if str(existing["gateway_id"]) == str(gw["id"]):
                    # Already registered on this gateway: return cloud-authoritative record untouched.
                    synced.append({
                        "cloud_device_id": str(existing["id"]),
                        "source_id": existing["source_id"],
                        "device_type": existing["device_type"],
                        "source_kind": existing["source_kind"],
                        "label": existing["label"],
                        "status": existing["status"],
                        "capacity_kg": float(existing["capacity_kg"]) if existing["capacity_kg"] is not None else None,
                        "capabilities": existing.get("capabilities") or {},
                    })
                    continue

                if existing.get("gateway_status") not in ("replaced", "revoked"):
                    rejected.append({
                        "source_id": src,
                        "reason": "Device source identity is already active on another active gateway",
                        "retryable": False,
                    })
                    continue

                if isinstance(existing.get("capabilities"), dict):
                    inherited_caps = dict(existing["capabilities"])

                # Gateway replacement: retire old gateway's device row first to preserve 12 composite FKs.
                conn.execute(
                    """update public.devices
                       set status='retired', updated_at=now()
                       where id=%s""",
                    (existing["id"],),
                )
                mutated = True
            else:
                prior_retired = conn.execute(
                    """select capabilities
                       from public.devices
                       where branch_id=%s
                         and organization_id=%s
                         and source_id=%s
                         and status='retired'
                       order by updated_at desc
                       limit 1""",
                    (gw["branch_id"], gw["organization_id"], src),
                ).fetchone()
                if prior_retired and isinstance(prior_retired.get("capabilities"), dict):
                    inherited_caps = dict(prior_retired["capabilities"])

            merged_caps = {**inherited_caps, **(item.capabilities or {})}

            dev_row = conn.execute(
                """insert into public.devices
                   (organization_id, branch_id, gateway_id, source_id, device_type, source_kind,
                    label, status, capacity_kg, capabilities, approved_by, approved_at)
                   values (%s, %s, %s, %s, %s, %s, %s, 'active', %s, %s, %s, now())
                   returning id, source_id, device_type, source_kind, label, status, capacity_kg, capabilities""",
                (
                    gw["organization_id"],
                    gw["branch_id"],
                    gw["id"],
                    src,
                    item.device_type,
                    item.source_kind,
                    cleaned_label,
                    item.capacity_kg,
                    Jsonb(merged_caps),
                    approved_by,
                ),
            ).fetchone()
            mutated = True

            conn.execute(
                """update public.device_discoveries
                   set decision='approved', decided_by=%s, decided_at=now(),
                       device_id=%s, updated_at=now()
                   where gateway_id=%s and source_id=%s and decision='pending'""",
                (approved_by, dev_row["id"], gw["id"], src),
            )

            synced.append({
                "cloud_device_id": str(dev_row["id"]),
                "source_id": dev_row["source_id"],
                "device_type": dev_row["device_type"],
                "source_kind": dev_row["source_kind"],
                "label": dev_row["label"],
                "status": dev_row["status"],
                "capacity_kg": float(dev_row["capacity_kg"]) if dev_row["capacity_kg"] is not None else None,
                "capabilities": dev_row.get("capabilities") or {},
            })

        if mutated:
            rev_row = conn.execute(
                """update public.gateways
                   set config_revision = config_revision + 1, updated_at=now()
                   where id=%s
                   returning config_revision""",
                (gw["id"],),
            ).fetchone()
            if rev_row and rev_row.get("config_revision") is not None:
                config_revision = int(rev_row["config_revision"])

    return {
        "devices": synced,
        "rejected": rejected,
        "config_revision": config_revision,
    }


@router.post("/discoveries")
def ingest_device_discoveries(batch: EdgeDiscoveriesBatch, gw=Depends(_gateway)):
    if gw["status"] != "active":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Gateway is not active")

    now = datetime.now(timezone.utc)
    accepted_ids: List[str] = []
    rejected: List[Dict[str, Any]] = []
    with _database() as conn:
        for cand in batch.candidates:
            first_seen = cand.first_seen_at or now
            last_seen = cand.last_seen_at or now

            inserted = conn.execute(
                """insert into public.device_discoveries
                   (organization_id, branch_id, gateway_id, candidate_id, source_id, proposed_type,
                    evidence_quality, first_seen_at, last_seen_at, decision)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'pending')
                   on conflict do nothing returning candidate_id""",
                (
                    gw["organization_id"],
                    gw["branch_id"],
                    gw["id"],
                    cand.candidate_id,
                    cand.source_id,
                    cand.proposed_type,
                    Jsonb(cand.evidence_quality),
                    first_seen,
                    last_seen,
                ),
            ).fetchone()
            if inserted:
                accepted_ids.append(str(cand.candidate_id))
                continue
            existing = conn.execute(
                """select source_id from public.device_discoveries
                   where gateway_id=%s and candidate_id=%s""",
                (gw["id"], cand.candidate_id),
            ).fetchone()
            if existing and existing["source_id"] == cand.source_id:
                accepted_ids.append(str(cand.candidate_id))
            else:
                rejected.append({"candidate_id": str(cand.candidate_id),
                                 "reason": "Conflicting discovery identity", "retryable": False})

    return {"status": "success", "accepted_ids": accepted_ids, "rejected": rejected}


def _upsert_lpg_latest_and_dispatch(
    conn,
    gw: dict,
    latest_lpg_by_device: Dict[Any, tuple[datetime, str, Dict[str, Any], Any]],
) -> None:
    if not latest_lpg_by_device:
        return
    for effective_ts, _rec_key, dev, rec in latest_lpg_by_device.values():
        conn.execute(
            """insert into public.lpg_latest
               (device_id, organization_id, branch_id, gateway_id, record_id,
                effective_at, gateway_receipt_at, source_recorded_at, cloud_received_at,
                payload, quality)
               values (%s, %s, %s, %s, %s, %s, %s, %s, now(), %s, %s)
               on conflict (device_id) do update set
                   gateway_id = excluded.gateway_id,
                   branch_id = excluded.branch_id,
                   organization_id = excluded.organization_id,
                   record_id = excluded.record_id,
                   effective_at = excluded.effective_at,
                   gateway_receipt_at = excluded.gateway_receipt_at,
                   source_recorded_at = excluded.source_recorded_at,
                   cloud_received_at = excluded.cloud_received_at,
                   payload = excluded.payload,
                   quality = excluded.quality
               where (excluded.effective_at, excluded.record_id)
                     >= (public.lpg_latest.effective_at, public.lpg_latest.record_id)""",
            (
                dev["id"],
                gw["organization_id"],
                gw["branch_id"],
                gw["id"],
                rec.record_id,
                effective_ts,
                rec.gateway_receipt_at,
                rec.source_recorded_at,
                Jsonb(rec.payload),
                Jsonb(rec.quality),
            ),
        )
    try:
        from lpg_operations import (
            _gas_interpretation_from_observation,
            _project_safety_observation,
            get_cached_branch_lpg_alert_settings,
        )
        from push_notifications import evaluate_and_dispatch_lpg_observation

        branch_cfg: Dict[str, Any] | None = None
        try:
            branch_cfg, _digest = get_cached_branch_lpg_alert_settings(
                conn,
                gw["branch_id"],
                gw["organization_id"],
            )
        except Exception:
            branch_cfg = None

        eval_now = datetime.now(timezone.utc)
        for _ts, _rec_key, dev, rec in latest_lpg_by_device.values():
            obs_row = {
                "record_id": rec.record_id,
                "source_id": dev["source_id"],
                "source_kind": dev["source_kind"],
                "gateway_receipt_at": rec.gateway_receipt_at,
                "source_recorded_at": rec.source_recorded_at,
                "cloud_received_at": eval_now,
                "payload": rec.payload,
                "quality": rec.quality,
            }
            obs = _project_safety_observation(obs_row, eval_now)
            gas_info = _gas_interpretation_from_observation(obs)
            with conn.transaction():
                evaluate_and_dispatch_lpg_observation(
                    conn,
                    device={
                        "id": dev["id"],
                        "organization_id": gw["organization_id"],
                        "branch_id": gw["branch_id"],
                        "source_id": dev["source_id"],
                        "label": dev.get("label") or dev["source_id"],
                        "status": dev.get("status") or "active",
                        **({"lpg_config": branch_cfg} if branch_cfg is not None else {}),
                    },
                    observation=obs,
                    gas_info=gas_info,
                )
    except Exception as exc:
        logger.warning("LPG Web Push evaluation skipped (%s)", type(exc).__name__)


@router.post("/sync")
def sync_telemetry_batch(batch: EdgeSyncBatch, gw=Depends(_gateway)):
    if gw["status"] != "active":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Gateway is not active")

    if batch.gateway_id != gw["id"]:
        raise HTTPException(status.HTTP_409_CONFLICT, "Gateway identity mismatch in batch payload")

    accepted_ids: List[int] = []
    rejected: List[Dict[str, Any]] = []

    global _LAST_TELEMETRY_PRUNE_AT

    from push_notifications import deferred_push_delivery, dispatch_post_commit_async

    with deferred_push_delivery() as push_plan:
        with _database() as conn:
            conn.execute(
                """update public.gateways
                   set last_contact_at=now(), last_sync_at=now()
                   where id=%s
                     and (
                         last_contact_at is null
                         or last_contact_at < now() - interval '15 seconds'
                         or last_sync_at is null
                         or last_sync_at < now() - interval '15 seconds'
                     )""",
                (gw["id"],),
            )

            if batch.heartbeat and not batch.records:
                return {"accepted_ids": [], "rejected": [], "config_revision": gw["config_revision"]}

            # Get active and maintenance devices for this branch
            devices = conn.execute(
                "select id, source_id, source_kind, device_type, label, status from public.devices where gateway_id=%s and status in ('active', 'maintenance')",
                (gw["id"],),
            ).fetchall()
            device_map = {d["source_id"]: d for d in devices}
            latest_lpg_by_device: Dict[Any, tuple[datetime, str, Dict[str, Any], EdgeTelemetryRecord]] = {}
            persisted_any = False

            for record in batch.records:
                src_id = record.source_id or record.device_id
                if not src_id or src_id not in device_map:
                    rejected.append({
                        "record_id": str(record.record_id),
                        "edge_id": record.edge_id,
                        "reason": f"Unregistered or unapproved source identity '{src_id}'",
                        "retryable": False,
                    })
                    continue

                dev = device_map[src_id]
                if dev.get("device_type") in _MACHINE_DEVICE_TYPES:
                    # Machine state and cycle history live in machine_latest and machine_cycles.
                    accepted_ids.append(record.edge_id)
                    continue

                effective_ts = _effective_observation_time(
                    record.source_recorded_at,
                    record.gateway_receipt_at,
                    record.quality,
                )

                inserted = conn.execute(
                    """insert into public.telemetry_observations
                       (organization_id, branch_id, gateway_id, record_id, device_id, source_id,
                        source_kind, boot_id, sequence, gateway_receipt_at, source_recorded_at,
                        effective_at, payload, quality)
                       values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                       on conflict (gateway_id, record_id) do nothing returning id""",
                    (
                        gw["organization_id"],
                        gw["branch_id"],
                        gw["id"],
                        record.record_id,
                        dev["id"],
                        src_id,
                        dev["source_kind"],
                        record.boot_id,
                        record.sequence,
                        record.gateway_receipt_at,
                        record.source_recorded_at,
                        effective_ts,
                        Jsonb(record.payload),
                        Jsonb(record.quality),
                    ),
                ).fetchone()
                if not inserted:
                    existing = conn.execute(
                        """select source_id, payload from public.telemetry_observations
                           where gateway_id=%s and record_id=%s""",
                        (gw["id"], record.record_id),
                    ).fetchone()
                    if not existing or existing["source_id"] != src_id or existing["payload"] != record.payload:
                        rejected.append({"record_id": str(record.record_id), "edge_id": record.edge_id,
                                         "reason": "Conflicting record identity", "retryable": False})
                        continue
                persisted_any = True
                accepted_ids.append(record.edge_id)
                if dev.get("device_type") == "lpg_edge_node":
                    rec_key = str(record.record_id)
                    prev_best = latest_lpg_by_device.get(dev["id"])
                    if prev_best is None or (effective_ts, rec_key) >= (prev_best[0], prev_best[1]):
                        latest_lpg_by_device[dev["id"]] = (effective_ts, rec_key, dev, record)

            _upsert_lpg_latest_and_dispatch(conn, gw, latest_lpg_by_device)

            prune_now = datetime.now(timezone.utc)
            if persisted_any and (
                _LAST_TELEMETRY_PRUNE_AT is None
                or prune_now - _LAST_TELEMETRY_PRUNE_AT >= timedelta(hours=24)
            ):
                try:
                    with conn.transaction():
                        conn.execute("select public.prune_old_lpg_telemetry(90)")
                    _LAST_TELEMETRY_PRUNE_AT = prune_now
                except Exception as exc:
                    logger.warning("Telemetry retention prune skipped (%s)", type(exc).__name__)

    dispatch_post_commit_async(push_plan)
    return {
        "accepted_ids": accepted_ids,
        "rejected": rejected,
        "config_revision": gw["config_revision"],
    }


@router.post("/lpg-presence")
def sync_lpg_presence_batch(batch: EdgeLpgPresenceBatch, gw=Depends(_gateway)):
    """Upsert live LPG presence into public.lpg_latest without appending telemetry history rows."""
    if gw["status"] != "active":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Gateway is not active")

    if batch.gateway_id != gw["id"]:
        raise HTTPException(status.HTTP_409_CONFLICT, "Gateway identity mismatch in presence payload")

    accepted_source_ids: List[str] = []
    rejected: List[Dict[str, Any]] = []

    from push_notifications import deferred_push_delivery, dispatch_post_commit_async

    with deferred_push_delivery() as push_plan:
        with _database() as conn:
            conn.execute(
                """update public.gateways
                   set last_contact_at=now(), last_sync_at=now()
                   where id=%s
                     and (
                         last_contact_at is null
                         or last_contact_at < now() - interval '15 seconds'
                         or last_sync_at is null
                         or last_sync_at < now() - interval '15 seconds'
                     )""",
                (gw["id"],),
            )
            if not batch.nodes:
                return {
                    "accepted_source_ids": [],
                    "rejected": [],
                    "config_revision": gw["config_revision"],
                }

            devices = conn.execute(
                """select id, source_id, source_kind, device_type, label, status
                   from public.devices
                   where gateway_id=%s and device_type='lpg_edge_node' and status in ('active', 'maintenance')""",
                (gw["id"],),
            ).fetchall()
            device_map = {d["source_id"]: d for d in devices}
            latest_lpg_by_device: Dict[Any, tuple[datetime, str, Dict[str, Any], Any]] = {}

            for node in batch.nodes:
                dev = device_map.get(node.source_id)
                if not dev:
                    rejected.append({"source_id": node.source_id, "reason": "Unregistered or inactive LPG device"})
                    continue
                effective_ts = _effective_observation_time(
                    node.source_recorded_at,
                    node.gateway_receipt_at,
                    node.quality,
                )
                rec_key = str(node.record_id)
                prev_best = latest_lpg_by_device.get(dev["id"])
                if prev_best is None or (effective_ts, rec_key) >= (prev_best[0], prev_best[1]):
                    latest_lpg_by_device[dev["id"]] = (effective_ts, rec_key, dev, node)
                accepted_source_ids.append(node.source_id)

            _upsert_lpg_latest_and_dispatch(conn, gw, latest_lpg_by_device)

    dispatch_post_commit_async(push_plan)
    return {
        "accepted_source_ids": accepted_source_ids,
        "rejected": rejected,
        "config_revision": gw["config_revision"],
    }


@router.post("/poll")
def poll_edge_commands(body: EdgePollRequest | None = None, gw=Depends(_gateway)):
    """Consolidated single-transaction edge poll for machine commands, LPG commands, and alert settings."""
    if gw["status"] != "active":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Gateway is not active")

    from lpg_operations import (
        _utc_iso,
        get_cached_branch_lpg_alert_settings,
        maybe_expire_lpg_commands,
    )
    from machine_operations import maybe_expire_machine_commands
    from push_notifications import dispatch_post_commit_async

    client_digest = (body.alert_settings_digest if body else None) or None

    with _database() as conn:
        conn.execute(
            """update public.gateways
               set last_contact_at=now()
               where id=%s
                 and (last_contact_at is null or last_contact_at < now() - interval '60 seconds')""",
            (gw["id"],),
        )
        maybe_expire_machine_commands(conn, gw["id"])
        maybe_expire_lpg_commands(conn, gw["id"])

        m_rows = conn.execute(
            """select c.id, c.action, c.arguments, c.expires_at, d.source_id,
                      dc.request_id as demo_request_id, dc.confirmed_at as demo_confirmed_at
               from public.machine_commands c
               join public.devices d on d.id = c.device_id
               left join public.demo_checkouts dc on dc.command_id = c.id
               where c.gateway_id=%s
                 and c.status in ('queued', 'dispatched')
                 and c.expires_at > now()
                 and d.status = 'active'
               order by c.issued_at
               limit 20""",
            (gw["id"],),
        ).fetchall()
        m_ids = [row["id"] for row in m_rows]
        if m_ids:
            conn.execute(
                """update public.machine_commands
                   set status='dispatched', dispatched_at=coalesce(dispatched_at, now())
                   where id = any(%s) and status = 'queued'""",
                (m_ids,),
            )

        l_rows = conn.execute(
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
            (gw["id"],),
        ).fetchall()
        l_ids = [row["id"] for row in l_rows]
        if l_ids:
            conn.execute(
                """update public.lpg_commands
                   set status='dispatched', dispatched_at=now()
                   where id = any(%s) and status = 'queued'""",
                (l_ids,),
            )

        branch_alerts, alert_digest = get_cached_branch_lpg_alert_settings(
            conn,
            gw.get("branch_id"),
            gw.get("organization_id"),
        )

    machine_commands: list[dict[str, Any]] = []
    for row in m_rows:
        item: dict[str, Any] = {
            "command_id": str(row["id"]),
            "source_id": row["source_id"],
            "action": row["action"],
            "arguments": row["arguments"],
            "expires_at": row["expires_at"].isoformat(),
        }
        if row.get("demo_request_id") is not None:
            confirmed_at = row.get("demo_confirmed_at")
            item["demo_checkout"] = {
                "request_id": str(row["demo_request_id"]),
                "confirmed_at": confirmed_at.astimezone(timezone.utc).isoformat()
                if isinstance(confirmed_at, datetime)
                else None,
            }
        machine_commands.append(item)

    lpg_commands = [
        {
            "command_id": str(row["id"]),
            "source_id": row["source_id"],
            "action": row["action"],
            "arguments": row.get("arguments") or {},
            "issued_at": _utc_iso(row.get("issued_at")),
            "expires_at": _utc_iso(row.get("expires_at")),
        }
        for row in l_rows
    ]

    try:
        dispatch_post_commit_async(include_schedule_sweep=True)
    except Exception:
        logger.debug("Scheduled maintenance push sweep skipped", exc_info=True)

    return {
        "machine_commands": machine_commands,
        "lpg_commands": lpg_commands,
        "config_revision": gw["config_revision"],
        "alert_settings_digest": alert_digest,
        "alert_settings": None
        if client_digest == alert_digest
        else {
            "gas_warn_ppm": branch_alerts["gas_warn_ppm"],
            "gas_crit_ppm": branch_alerts["gas_crit_ppm"],
            "low_lpg_warn_kg": branch_alerts["low_lpg_warn_kg"],
            "low_lpg_crit_kg": branch_alerts["low_lpg_crit_kg"],
        },
    }
