"""Public simulated checkout sessions synced between Pi 5 terminal bridge and Supabase/FastAPI."""

from datetime import datetime, timezone
from decimal import Decimal
import hashlib
import logging
import re
import threading
import time
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from psycopg.types.json import Jsonb

from edge import _gateway
from machine_operations import _active_device
from onboarding import _database

router = APIRouter()
logger = logging.getLogger(__name__)

TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{16,128}$")
SHA256_HEX_RE = re.compile(r"^[a-f0-9]{64}$")
PROGRAM_ID_RE = re.compile(r"^(?:quick|standard|p_[a-f0-9]{12})$")

PUBLIC_FRESH_SECONDS = 45
READ_RATE_LIMIT_MAX = 180
READ_RATE_LIMIT_WINDOW_SECONDS = 300
CONFIRM_TOKEN_RATE_LIMIT_MAX = 15
CONFIRM_IP_RATE_LIMIT_MAX = 60
CONFIRM_RATE_LIMIT_WINDOW_SECONDS = 300

_RATE_LOCK = threading.Lock()
_READ_ATTEMPTS: dict[str, list[float]] = {}
_CONFIRM_TOKEN_ATTEMPTS: dict[str, list[float]] = {}
_CONFIRM_IP_ATTEMPTS: dict[str, list[float]] = {}


class EdgeDemoCheckoutCreate(BaseModel):
    request_id: UUID
    source_id: str = Field(min_length=1, max_length=100)
    token_hash: str
    program_id: str
    program_name: str = Field(min_length=1, max_length=64)
    price_myr: Decimal = Field(ge=0, le=999, max_digits=8, decimal_places=2)
    settings_hash: str
    expires_at: datetime

    @field_validator("token_hash", "settings_hash")
    @classmethod
    def validate_hex_hash(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not SHA256_HEX_RE.fullmatch(cleaned):
            raise ValueError("Invalid SHA-256 hex digest")
        return cleaned

    @field_validator("program_id")
    @classmethod
    def validate_program_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not PROGRAM_ID_RE.fullmatch(cleaned):
            raise ValueError("Unsupported program ID")
        return cleaned

    @field_validator("program_name")
    @classmethod
    def validate_program_name(cls, value: str) -> str:
        cleaned = " ".join(value.strip().split())
        if not cleaned:
            raise ValueError("Program name is required")
        return cleaned[:64]

    @field_validator("expires_at")
    @classmethod
    def validate_expires_at(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


def _set_no_store_headers(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"


def _hash_token(raw_token: str) -> str:
    cleaned = raw_token.strip()
    if not TOKEN_RE.fullmatch(cleaned):
        raise HTTPException(404, "Checkout not found")
    return hashlib.sha256(cleaned.encode("ascii")).hexdigest()


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    first = forwarded.split(",")[0].strip() if forwarded else ""
    return first or (request.client.host if request.client else "unknown")


def _enforce_rate_limit(
    bucket: dict[str, list[float]],
    key: str,
    limit: int,
    window_seconds: int,
) -> None:
    now = time.monotonic()
    with _RATE_LOCK:
        recent = [ts for ts in bucket.get(key, []) if now - ts < window_seconds]
        if len(recent) >= limit:
            bucket[key] = recent
            raise HTTPException(429, "Too many requests; please wait a moment.")
        recent.append(now)
        bucket[key] = recent
        if len(bucket) > 2000:
            stale = [k for k, vals in bucket.items() if not vals or now - vals[-1] >= window_seconds]
            for k in stale[:500]:
                bucket.pop(k, None)


def _derive_checkout_status(row: dict[str, Any], now: datetime) -> str:
    if row.get("confirmed_at") is not None or row.get("command_id") is not None:
        return "confirmed"
    if row.get("cancelled_at") is not None:
        return "cancelled"
    expires_at = row.get("expires_at")
    if isinstance(expires_at, datetime) and expires_at <= now:
        return "expired"
    return "awaiting_demo_payment"


def _public_checkout_payload(row: dict[str, Any], now: datetime) -> dict[str, Any]:
    status = _derive_checkout_status(row, now)
    state_payload = row.get("state_payload") if isinstance(row.get("state_payload"), dict) else {}
    cloud_seen_at = row.get("cloud_seen_at")
    fresh = bool(
        isinstance(cloud_seen_at, datetime)
        and (now - cloud_seen_at).total_seconds() <= PUBLIC_FRESH_SECONDS
    )
    machine_state = str(state_payload.get("state") or "unknown").lower() if fresh else "unknown"
    remaining_raw = state_payload.get("remaining_seconds") if fresh else None
    remaining_seconds = remaining_raw if isinstance(remaining_raw, int) and remaining_raw >= 0 else None
    price = Decimal(str(row["price_myr"]))
    expires_at = row["expires_at"]
    confirmed_at = row.get("confirmed_at")

    return {
        "program_id": row["program_id"],
        "program_name": row["program_name"],
        "price_myr": f"{price:.2f}",
        "machine_label": row.get("machine_label") or row["source_id"],
        "branch_name": row.get("branch_name") or "SpinSense Laundry",
        "branch_service_status": row.get("branch_service_status") or "open",
        "status": status,
        "command_id": str(row["command_id"]) if row.get("command_id") else None,
        "command_status": row.get("command_status"),
        "command_reason": row.get("command_reason"),
        "machine_state": machine_state,
        "remaining_seconds": remaining_seconds,
        "expires_at": expires_at.astimezone(timezone.utc).isoformat()
        if isinstance(expires_at, datetime)
        else str(expires_at),
        "confirmed_at": confirmed_at.astimezone(timezone.utc).isoformat()
        if isinstance(confirmed_at, datetime)
        else None,
    }


def _load_public_checkout_by_hash(conn, t_hash: str, *, for_update: bool = False) -> dict[str, Any] | None:
    lock_clause = " for update of dc" if for_update else ""
    return conn.execute(
        f"""select dc.id, dc.request_id, dc.token_hash, dc.device_id, dc.gateway_id,
                   dc.branch_id, dc.organization_id, dc.source_id, dc.program_id,
                   dc.program_name, dc.price_myr, dc.settings_hash, dc.command_id,
                   dc.created_at, dc.expires_at, dc.confirmed_at, dc.cancelled_at,
                   d.label as machine_label, d.status as device_status,
                   d.source_kind as device_source_kind, d.device_type as device_type,
                   b.name as branch_name, b.service_status as branch_service_status,
                   g.status as gateway_status,
                   mc.status as command_status, mc.reason as command_reason,
                   ml.state_payload as state_payload, ml.cloud_seen_at as cloud_seen_at
            from public.demo_checkouts dc
            join public.devices d on d.id = dc.device_id
            join public.branches b on b.id = dc.branch_id
            join public.gateways g on g.id = dc.gateway_id
            left join public.machine_commands mc on mc.id = dc.command_id
            left join public.machine_latest ml on ml.device_id = dc.device_id
            where dc.token_hash = %s{lock_clause}""",
        (t_hash,),
    ).fetchone()


@router.post("/edge/demo-checkouts")
def upsert_edge_demo_checkout(body: EdgeDemoCheckoutCreate, gateway=Depends(_gateway)):
    if gateway["status"] != "active":
        raise HTTPException(403, "Gateway is not active")

    now = datetime.now(timezone.utc)
    with _database() as conn:
        device = _active_device(conn, gateway["id"], body.source_id)
        if not device:
            raise HTTPException(404, "Approved machine not found")

        existing = conn.execute(
            """select id, gateway_id, device_id, token_hash, program_id, settings_hash,
                      expires_at, confirmed_at, cancelled_at, command_id
               from public.demo_checkouts
               where request_id = %s
               for update""",
            (body.request_id,),
        ).fetchone()
        if existing:
            if (
                str(existing["gateway_id"]) != str(gateway["id"])
                or str(existing["device_id"]) != str(device["id"])
                or existing["token_hash"] != body.token_hash
                or existing["program_id"] != body.program_id
                or existing["settings_hash"] != body.settings_hash
            ):
                raise HTTPException(409, "Request ID conflict for demo checkout")
            return {
                "accepted": True,
                "request_id": str(body.request_id),
                "status": _derive_checkout_status(existing, now),
            }

        if body.expires_at <= now:
            raise HTTPException(422, "Checkout expiry must be in the future")

        # Cancel any stale unconfirmed cloud checkouts on the same device if superseded.
        active_other = conn.execute(
            """select id from public.demo_checkouts
               where device_id = %s
                 and confirmed_at is null
                 and cancelled_at is null
                 and expires_at > now()
               limit 1
               for update""",
            (device["id"],),
        ).fetchone()
        if active_other:
            raise HTTPException(409, "A checkout is already active for this machine")

        conn.execute(
            """insert into public.demo_checkouts
               (id, request_id, token_hash, device_id, gateway_id, branch_id, organization_id,
                source_id, program_id, program_name, price_myr, settings_hash, expires_at)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (
                uuid4(),
                body.request_id,
                body.token_hash,
                device["id"],
                device["gateway_id"],
                device["branch_id"],
                device["organization_id"],
                device["source_id"],
                body.program_id,
                body.program_name,
                body.price_myr,
                body.settings_hash,
                body.expires_at,
            ),
        )

    return {
        "accepted": True,
        "request_id": str(body.request_id),
        "status": "awaiting_demo_payment",
    }


@router.post("/edge/demo-checkouts/{request_id}/cancel")
def cancel_edge_demo_checkout(request_id: UUID, gateway=Depends(_gateway)):
    if gateway["status"] != "active":
        raise HTTPException(403, "Gateway is not active")

    now = datetime.now(timezone.utc)
    with _database() as conn:
        row = conn.execute(
            """select id, confirmed_at, cancelled_at, command_id, expires_at
               from public.demo_checkouts
               where request_id = %s and gateway_id = %s
               for update""",
            (request_id, gateway["id"]),
        ).fetchone()
        if not row:
            return {"accepted": True, "status": "missing"}
        if row.get("confirmed_at") is not None or row.get("command_id") is not None:
            return {"accepted": True, "status": "confirmed"}
        if row.get("cancelled_at") is not None:
            return {"accepted": True, "status": "cancelled"}
        if isinstance(row.get("expires_at"), datetime) and row["expires_at"] <= now:
            return {"accepted": True, "status": "expired"}

        conn.execute(
            """update public.demo_checkouts
               set cancelled_at = coalesce(cancelled_at, now()),
                   expires_at = least(expires_at, now())
               where id = %s""",
            (row["id"],),
        )
    return {"accepted": True, "status": "cancelled"}


@router.get("/public/demo-checkouts/{token}")
def get_public_demo_checkout(token: str, response: Response):
    _set_no_store_headers(response)
    t_hash = _hash_token(token)
    _enforce_rate_limit(
        _READ_ATTEMPTS, t_hash, READ_RATE_LIMIT_MAX, READ_RATE_LIMIT_WINDOW_SECONDS
    )
    now = datetime.now(timezone.utc)
    with _database(read_only=True) as conn:
        row = _load_public_checkout_by_hash(conn, t_hash, for_update=False)
        if not row:
            raise HTTPException(404, "Checkout not found")
        return _public_checkout_payload(row, now)


@router.post("/public/demo-checkouts/{token}/confirm")
def confirm_public_demo_checkout(token: str, request: Request, response: Response):
    _set_no_store_headers(response)
    t_hash = _hash_token(token)
    _enforce_rate_limit(
        _CONFIRM_TOKEN_ATTEMPTS,
        t_hash,
        CONFIRM_TOKEN_RATE_LIMIT_MAX,
        CONFIRM_RATE_LIMIT_WINDOW_SECONDS,
    )
    _enforce_rate_limit(
        _CONFIRM_IP_ATTEMPTS,
        _client_ip(request),
        CONFIRM_IP_RATE_LIMIT_MAX,
        CONFIRM_RATE_LIMIT_WINDOW_SECONDS,
    )

    now = datetime.now(timezone.utc)
    with _database() as conn:
        row = _load_public_checkout_by_hash(conn, t_hash, for_update=True)
        if not row:
            raise HTTPException(404, "Checkout not found")

        if row.get("confirmed_at") is not None or row.get("command_id") is not None:
            return _public_checkout_payload(row, now)

        if row.get("cancelled_at") is not None:
            raise HTTPException(409, "Checkout was cancelled on the machine terminal.")

        if isinstance(row.get("expires_at"), datetime) and row["expires_at"] <= now:
            raise HTTPException(409, "Checkout expired. Select a program again on the machine.")

        if row.get("branch_service_status") != "open":
            raise HTTPException(409, "Branch is currently closed.")

        if (
            row.get("device_status") != "active"
            or row.get("device_source_kind") != "simulated"
            or row.get("device_type") not in {"washer", "dryer", "washer_dryer"}
            or row.get("gateway_status") != "active"
        ):
            raise HTTPException(409, "Machine is currently unavailable.")

        cloud_seen_at = row.get("cloud_seen_at")
        state_payload = row.get("state_payload") if isinstance(row.get("state_payload"), dict) else {}
        if (
            not isinstance(cloud_seen_at, datetime)
            or (now - cloud_seen_at).total_seconds() > PUBLIC_FRESH_SECONDS
        ):
            raise HTTPException(409, "Machine telemetry is offline. Try again in a moment.")

        if str(state_payload.get("state") or "").lower() != "idle":
            raise HTTPException(409, "Machine is not idle right now.")

        pending = conn.execute(
            """select id from public.machine_commands
               where device_id = %s
                 and status in ('queued', 'dispatched')
                 and expires_at > now()
               limit 1""",
            (row["device_id"],),
        ).fetchone()
        if pending:
            raise HTTPException(409, "Another command is already pending for this machine.")

        command_id = uuid4()
        arguments = {
            "program_id": row["program_id"],
            "settings_hash": row["settings_hash"],
        }
        conn.execute(
            """insert into public.machine_commands
               (id, device_id, gateway_id, branch_id, organization_id,
                action, arguments, status, actor_user_id, expires_at)
               values (%s, %s, %s, %s, %s, 'start', %s, 'queued', null, now() + interval '30 seconds')""",
            (
                command_id,
                row["device_id"],
                row["gateway_id"],
                row["branch_id"],
                row["organization_id"],
                Jsonb(arguments),
            ),
        )
        conn.execute(
            """update public.demo_checkouts
               set confirmed_at = now(), command_id = %s
               where id = %s""",
            (command_id, row["id"]),
        )
        refreshed = _load_public_checkout_by_hash(conn, t_hash, for_update=False) or row
        return _public_checkout_payload(refreshed, datetime.now(timezone.utc))
