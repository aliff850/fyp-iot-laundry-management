"""Supabase-verified, database-authorized onboarding boundary."""

import base64
import json
import logging
import os
import re
import threading
import time
from collections import deque
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
import psycopg
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from psycopg.rows import dict_row
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))

router = APIRouter()
logger = logging.getLogger(__name__)
PERSONNEL_ROLES = {"branch_manager", "machine_maintenance", "lpg_maintenance"}
PHONE = re.compile(r"^[+()0-9 .-]{7,32}$")
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")

_EMAIL_CHECK_WINDOW_SECONDS = 60.0
_EMAIL_CHECK_MAX_ATTEMPTS = 20
_EMAIL_CHECK_LOCK = threading.Lock()
_EMAIL_CHECK_ATTEMPTS: dict[str, deque[float]] = {}

_DEFAULT_HTTPX_GET = httpx.get
_DEFAULT_HTTPX_PUT = httpx.put
_DEFAULT_PSYCOPG_CONNECT = psycopg.connect

_HTTP_CLIENT = httpx.Client(
    timeout=5,
    limits=httpx.Limits(max_keepalive_connections=20, max_connections=50),
)

_TOKEN_CACHE_TTL_SECONDS = 45.0
_TOKEN_CACHE_LOCK = threading.Lock()
_TOKEN_CACHE: dict[tuple[str, str], tuple[float, dict]] = {}
_TOKEN_INFLIGHT_LOCK = threading.Lock()
_TOKEN_INFLIGHT: dict[tuple[str, str], threading.Event] = {}

_DB_POOL_MAX_IDLE = 8
_DB_POOL_MIN_WARM = 1
_DB_IDLE_CHECK_SECONDS = 45.0
_DB_POOL_LOCK = threading.Lock()
_DB_IDLE_POOL: dict[str, deque[tuple[psycopg.Connection, float]]] = {}


def _jwt_remaining_seconds(token: str) -> float | None:
    """Return remaining seconds until unverified JWT `exp`, or None for opaque tokens."""
    parts = token.split(".")
    if len(parts) != 3 or not parts[1]:
        return None
    try:
        padded = parts[1] + "=" * (-len(parts[1]) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        exp = payload.get("exp")
        if isinstance(exp, (int, float)) and not isinstance(exp, bool):
            return float(exp) - time.time()
    except Exception:
        return None
    return None


def warm_db_pool(target_idle: int = _DB_POOL_MIN_WARM) -> None:
    """Best-effort warm-up of idle DB pool connections on server startup."""
    if psycopg.connect is not _DEFAULT_PSYCOPG_CONNECT:
        return
    try:
        _, _, dsn = _configuration()
    except HTTPException:
        return
    with _DB_POOL_LOCK:
        existing = len(_DB_IDLE_POOL.get(dsn, ()))
    needed = max(0, min(target_idle, _DB_POOL_MAX_IDLE) - existing)
    for _ in range(needed):
        try:
            conn = psycopg.connect(dsn, row_factory=dict_row, connect_timeout=5)
            _return_db_connection(dsn, conn)
        except Exception:
            break


def _http_get(url: str, **kwargs):
    if httpx.get is not _DEFAULT_HTTPX_GET:
        return httpx.get(url, **kwargs)
    return _HTTP_CLIENT.get(url, **kwargs)


def _http_put(url: str, **kwargs):
    if httpx.put is not _DEFAULT_HTTPX_PUT:
        return httpx.put(url, **kwargs)
    return _HTTP_CLIENT.put(url, **kwargs)


def _configuration():
    url = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_PUBLISHABLE_KEY", "")
    database = os.getenv("DATABASE_URL", "")
    if not url.startswith("https://") or not key or not database:
        raise HTTPException(503, "Onboarding service is not configured")
    return url, key, database


def _checkout_db_connection(dsn: str) -> psycopg.Connection:
    now = time.monotonic()
    with _DB_POOL_LOCK:
        bucket = _DB_IDLE_POOL.get(dsn)
        while bucket:
            conn, returned_at = bucket.pop()
            if getattr(conn, "closed", False) or getattr(conn, "broken", False):
                try:
                    conn.close()
                except Exception:
                    pass
                continue
            if (now - returned_at) > _DB_IDLE_CHECK_SECONDS:
                try:
                    conn.execute("SELECT 1")
                    conn.rollback()
                except Exception:
                    try:
                        conn.close()
                    except Exception:
                        pass
                    continue
            return conn
    return psycopg.connect(dsn, row_factory=dict_row, connect_timeout=5)


def _return_db_connection(dsn: str, conn: psycopg.Connection) -> None:
    if getattr(conn, "closed", False) or getattr(conn, "broken", False):
        try:
            conn.close()
        except Exception:
            pass
        return
    with _DB_POOL_LOCK:
        bucket = _DB_IDLE_POOL.setdefault(dsn, deque())
        if len(bucket) < _DB_POOL_MAX_IDLE:
            bucket.append((conn, time.monotonic()))
            return
    try:
        conn.close()
    except Exception:
        pass


def _log_database_failure(exc: psycopg.Error, phase: str) -> None:
    """Report a fixed diagnostic category without logging the DSN or exception text."""
    detail = str(exc).lower()
    if "password authentication failed" in detail:
        category = "authentication"
    elif "tenant or user not found" in detail:
        category = "pooler_identity"
    elif "could not translate host name" in detail or "name or service not known" in detail:
        category = "dns"
    elif "timeout" in detail or "timed out" in detail:
        category = "timeout"
    elif "connection refused" in detail:
        category = "connection_refused"
    elif "no route to host" in detail:
        category = "network_route"
    elif "too many clients" in detail or "too many connections" in detail:
        category = "connection_limit"
    else:
        category = "other"
    logger.error(
        "spinsense_database_unavailable phase=%s category=%s error_type=%s sqlstate=%s",
        phase,
        category,
        type(exc).__name__,
        exc.sqlstate or "none",
    )


@contextmanager
def _database(read_only: bool = False, **_kwargs):
    _, _, dsn = _configuration()
    if psycopg.connect is not _DEFAULT_PSYCOPG_CONNECT:
        phase = "connect"
        try:
            with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=5) as conn:
                phase = "operation"
                if read_only:
                    try:
                        conn.read_only = True
                    except Exception:
                        pass
                yield conn
        except psycopg.Error as exc:
            _log_database_failure(exc, phase)
            raise HTTPException(503, "Onboarding database is unavailable") from exc
        return

    conn: psycopg.Connection | None = None
    phase = "connect"
    try:
        conn = _checkout_db_connection(dsn)
        phase = "operation"
        if read_only:
            try:
                conn.read_only = True
            except Exception:
                pass
        try:
            yield conn
            if not read_only:
                conn.commit()
            else:
                conn.rollback()
        except Exception:
            if not getattr(conn, "closed", False):
                try:
                    conn.rollback()
                except psycopg.Error:
                    pass
            raise
    except psycopg.Error as exc:
        _log_database_failure(exc, phase)
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
            conn = None
        raise HTTPException(503, "Onboarding database is unavailable") from exc
    finally:
        if conn is not None:
            if read_only:
                try:
                    conn.read_only = False
                except Exception:
                    try:
                        conn.close()
                    except Exception:
                        pass
                    conn = None
            if conn is not None:
                _return_db_connection(dsn, conn)


def _user(authorization: str | None = Header(default=None)):
    url, key, _ = _configuration()
    if not authorization or not authorization.startswith("Bearer ") or len(authorization) > 8192:
        raise HTTPException(401, "A valid Supabase session is required")
    token = authorization[7:]
    if not token or any(c.isspace() for c in token):
        raise HTTPException(401, "A valid Supabase session is required")

    use_cache = httpx.get is _DEFAULT_HTTPX_GET
    cache_key = (url, token)
    exp_remaining: float | None = None
    inflight_event: threading.Event | None = None
    is_leader = False

    if use_cache:
        exp_remaining = _jwt_remaining_seconds(token)
        if exp_remaining is not None and exp_remaining <= 0:
            raise HTTPException(401, "A valid Supabase session is required")

        now = time.monotonic()
        with _TOKEN_CACHE_LOCK:
            cached = _TOKEN_CACHE.get(cache_key)
            if cached and cached[0] > now:
                user_copy = dict(cached[1])
                _assert_confirmed_active(user_copy)
                return user_copy
            if cached:
                _TOKEN_CACHE.pop(cache_key, None)

        with _TOKEN_INFLIGHT_LOCK:
            existing_event = _TOKEN_INFLIGHT.get(cache_key)
            if existing_event is None:
                inflight_event = threading.Event()
                _TOKEN_INFLIGHT[cache_key] = inflight_event
                is_leader = True
            else:
                inflight_event = existing_event

        if not is_leader and inflight_event is not None:
            inflight_event.wait(timeout=6.0)
            now = time.monotonic()
            with _TOKEN_CACHE_LOCK:
                cached = _TOKEN_CACHE.get(cache_key)
                if cached and cached[0] > now:
                    user_copy = dict(cached[1])
                    _assert_confirmed_active(user_copy)
                    return user_copy

    try:
        try:
            response = _http_get(
                f"{url}/auth/v1/user",
                headers={"apikey": key, "Authorization": f"Bearer {token}"},
                timeout=5,
            )
        except httpx.RequestError as exc:
            raise HTTPException(503, "Identity service is unavailable") from exc
        if response.status_code in (401, 403):
            raise HTTPException(401, "A valid Supabase session is required")
        if response.status_code != 200:
            raise HTTPException(503, "Identity service is unavailable")
        try:
            user = response.json()
            user["id"] = str(UUID(user["id"]))
        except (ValueError, KeyError, TypeError) as exc:
            raise HTTPException(503, "Identity response is invalid") from exc
        _assert_confirmed_active(user)
        if use_cache:
            ttl = _TOKEN_CACHE_TTL_SECONDS
            if exp_remaining is not None:
                ttl = min(ttl, max(1.0, exp_remaining))
            with _TOKEN_CACHE_LOCK:
                if len(_TOKEN_CACHE) > 256:
                    _TOKEN_CACHE.clear()
                _TOKEN_CACHE[cache_key] = (time.monotonic() + ttl, dict(user))
        return user
    finally:
        if is_leader and inflight_event is not None:
            with _TOKEN_INFLIGHT_LOCK:
                if _TOKEN_INFLIGHT.get(cache_key) is inflight_event:
                    _TOKEN_INFLIGHT.pop(cache_key, None)
            inflight_event.set()


def _assert_confirmed_active(user):
    if not user.get("email_confirmed_at"):
        raise HTTPException(403, "Confirm your email before onboarding")
    if user.get("deleted_at"):
        raise HTTPException(403, "Account is inactive")
    banned_until = user.get("banned_until")
    if banned_until:
        try:
            if datetime.fromisoformat(banned_until.replace("Z", "+00:00")) > datetime.now(timezone.utc):
                raise HTTPException(403, "Account is inactive")
        except (ValueError, TypeError) as exc:
            raise HTTPException(503, "Account activity could not be verified") from exc


def _intent(user):
    metadata = user.get("user_metadata") or {}
    if not isinstance(metadata, dict):
        raise HTTPException(422, "Registration details are invalid")
    intent = metadata.get("onboarding_intent")
    name = metadata.get("full_name")
    phone = metadata.get("phone")
    if not isinstance(name, str) or not 2 <= len(name.strip()) <= 100 or not isinstance(phone, str) or not PHONE.fullmatch(phone):
        raise HTTPException(422, "Registration details are incomplete")
    if not isinstance(intent, dict):
        raise HTTPException(422, "Registration intent is incomplete")
    if intent.get("kind") == "owner":
        value = intent.get("organization_name")
        if not isinstance(value, str) or not 1 <= len(value.strip()) <= 120:
            raise HTTPException(422, "Organization name is invalid")
        return "owner", value.strip(), name.strip(), phone
    if intent.get("kind") == "personnel":
        try:
            value = str(UUID(intent["organization_id"]))
        except (ValueError, KeyError, TypeError) as exc:
            raise HTTPException(422, "Organization selection is invalid") from exc
        return "personnel", value, name.strip(), phone
    raise HTTPException(422, "Registration intent is invalid")


def _role_metadata(user_id: str, role: str | None, user: dict):
    url, _, _ = _configuration()
    key = os.getenv("SUPABASE_SECRET_KEY", "")
    if not key:
        raise HTTPException(503, "Role administration is not configured")
    metadata = user.get("app_metadata") or {}
    if not isinstance(metadata, dict):
        raise HTTPException(503, "Identity metadata is invalid")
    # Preserve Supabase's system/provider metadata and change only our role key.
    try:
        response = _http_put(
            f"{url}/auth/v1/admin/users/{user_id}",
            headers={"apikey": key},
            json={"app_metadata": {**metadata, "role": role}},
            timeout=5,
        )
    except httpx.RequestError as exc:
        raise HTTPException(503, "Role synchronization is unavailable; retry") from exc
    if response.status_code != 200:
        raise HTTPException(503, "Role synchronization failed; retry")
    try:
        updated = response.json()
        updated = updated.get("user", updated)
        if updated["app_metadata"].get("role") != role:
            raise KeyError("role")
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise HTTPException(503, "Role synchronization could not be confirmed; retry") from exc
    with _TOKEN_CACHE_LOCK:
        _TOKEN_CACHE.clear()


def _status(conn, user_id: str):
    row = conn.execute(
        """select m.organization_id, m.state, m.role, m.active, o.name as organization_name,
                  o.state as organization_state, o.logo_url as organization_logo_url,
                  o.business_timezone, p.full_name, p.phone
           from public.memberships m
           join public.organizations o on o.id = m.organization_id
           left join public.profiles p on p.user_id = m.user_id
           where m.user_id = %s""", (user_id,),
    ).fetchone()
    if not row:
        return {"state": "incomplete", "organization": None, "role": None, "profile": None}
    state = row["state"]
    if not row["active"] or row["organization_state"] == "closed":
        state = "deactivated"
    elif state == "provisioning":
        state = "incomplete"
    profile = (
        {"full_name": row["full_name"], "phone": row.get("phone") or ""}
        if row.get("full_name") is not None
        else None
    )
    return {
        "state": state,
        "organization": {
            "id": str(row["organization_id"]),
            "name": row["organization_name"],
            "logo_url": row.get("organization_logo_url"),
            "business_timezone": row.get("business_timezone") or "Asia/Kuala_Lumpur",
        },
        "role": row["role"] if state in ("active", "approved_unassigned") else None,
        "profile": profile,
    }


class ProfileUpdate(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    phone: str = Field(min_length=7, max_length=32)

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not 2 <= len(cleaned) <= 100:
            raise ValueError("Enter your full name (2–100 characters).")
        return cleaned

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        cleaned = value.strip()
        if not PHONE.fullmatch(cleaned):
            raise ValueError("Enter a phone number, including its country or area code.")
        return cleaned


class OrganizationUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    business_timezone: str | None = Field(default=None, min_length=1, max_length=64)

    @field_validator("name")
    @classmethod
    def validate_org_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not 1 <= len(cleaned) <= 120:
            raise ValueError("Enter an organization name (1–120 characters).")
        return cleaned

    @field_validator("business_timezone")
    @classmethod
    def validate_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        try:
            ZoneInfo(cleaned)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Select a valid IANA business timezone.") from exc
        return cleaned


@router.get("/public/organizations")
def public_organizations():
    with _database() as conn:
        rows = conn.execute(
            "select id, name, logo_url from public.organizations where state = 'active' order by name, id limit 1000"
        ).fetchall()
    return {
        "organizations": [
            {
                "id": str(row["id"]),
                "name": row["name"],
                "logo_url": row.get("logo_url"),
            }
            for row in rows
        ]
    }


@router.get("/me")
@router.get("/onboarding")
def onboarding_status(user=Depends(_user)):
    with _database() as conn:
        return _status(conn, user["id"])


@router.patch("/me")
def update_own_profile(payload: ProfileUpdate, user=Depends(_user)):
    user_id = user["id"]
    with _database() as conn:
        member = conn.execute(
            """select m.state, m.active, o.state as organization_state
               from public.memberships m
               join public.organizations o on o.id = m.organization_id
               where m.user_id = %s
               for update of m""",
            (user_id,),
        ).fetchone()
        if not member:
            raise HTTPException(404, "Account profile is not initialized yet")
        if not member["active"] or member["state"] == "deactivated" or member["organization_state"] == "closed":
            raise HTTPException(403, "This account is inactive")
        conn.execute(
            "update public.profiles set full_name = %s, phone = %s where user_id = %s",
            (payload.full_name, payload.phone, user_id),
        )
        return _status(conn, user_id)


@router.patch("/organization")
def update_organization(payload: OrganizationUpdate, user=Depends(_user)):
    user_id = user["id"]
    with _database() as conn:
        organization_id = _owner_organization(conn, user_id)
        updated = conn.execute(
            """update public.organizations
               set name = %s,
                   business_timezone = coalesce(%s, business_timezone)
               where id = %s and state = 'active'
               returning id, name, business_timezone, logo_url""",
            (payload.name, payload.business_timezone, organization_id),
        ).fetchone()
        if not updated:
            raise HTTPException(404, "Active organization not found")
    return {
        "organization": {
            "id": str(updated["id"]),
            "name": updated["name"],
            "business_timezone": updated.get("business_timezone") or "Asia/Kuala_Lumpur",
            "logo_url": updated.get("logo_url"),
        }
    }


@router.post("/onboarding")
def complete_onboarding(user=Depends(_user)):
    user_id = user["id"]
    with _database() as conn:
        # Serializes first provision and retries for this identity.
        conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", (user_id,))
        existing = conn.execute(
            "select organization_id, state, role from public.memberships where user_id = %s for update", (user_id,)
        ).fetchone()
        if existing:
            frozen = conn.execute(
                "select intent_kind, intent_value from public.profiles where user_id=%s", (user_id,)
            ).fetchone()
            kind, value, _, _ = _intent(user)
            if not frozen or frozen["intent_kind"] != kind or frozen["intent_value"] != value:
                raise HTTPException(409, "Registration intent changed after onboarding began")
        if not existing:
            kind, value, name, phone = _intent(user)
            conn.execute(
                "insert into public.profiles(user_id, full_name, phone, intent_kind, intent_value) values (%s,%s,%s,%s,%s)",
                (user_id, name, phone, kind, value),
            )
            if kind == "owner":
                organization = conn.execute(
                    "insert into public.organizations(name, state) values (%s, 'provisioning') returning id",
                    (value,),
                ).fetchone()["id"]
                conn.execute(
                    "insert into public.memberships(user_id, organization_id, state, role) values (%s,%s,'provisioning','owner')",
                    (user_id, organization),
                )
            else:
                organization = conn.execute(
                    "select id from public.organizations where id = %s and state = 'active'", (value,)
                ).fetchone()
                if not organization:
                    raise HTTPException(409, "This organization is not available")
                organization = organization["id"]
                conn.execute(
                    "insert into public.memberships(user_id, organization_id, state) values (%s,%s,'pending')",
                    (user_id, organization),
                )
                conn.execute(
                    "insert into public.join_requests(user_id, organization_id, state) values (%s,%s,'pending')",
                    (user_id, organization),
                )
        elif existing["state"] not in ("provisioning", "active", "pending", "rejected", "approved_unassigned", "deactivated"):
            raise HTTPException(409, "An approval decision is in progress")
    # Auth administration and PostgreSQL cannot share a transaction. The owner is
    # deliberately non-active until metadata sync and the final database commit.
    if (not existing and kind == "owner") or (existing and existing["state"] == "provisioning"):
        _role_metadata(user_id, "owner", user)
        with _database() as conn:
            conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", (user_id,))
            conn.execute(
                "update public.memberships set state='active', updated_at=now() where user_id=%s and state='provisioning'",
                (user_id,),
            )
            conn.execute(
                "update public.organizations set state='active' where id=(select organization_id from public.memberships where user_id=%s and state='active') and state='provisioning'",
                (user_id,),
            )
    with _database() as conn:
        return _status(conn, user_id)


def _owner_organization(conn, user_id):
    row = conn.execute(
        """select m.organization_id from public.memberships m
           join public.organizations o on o.id=m.organization_id
           where m.user_id=%s and m.state='active' and m.role='owner'
             and m.active and o.state='active'""", (user_id,),
    ).fetchone()
    if not row:
        raise HTTPException(403, "An active owner membership is required")
    return row["organization_id"]


@router.get("/join-requests")
def join_requests(user=Depends(_user)):
    with _database() as conn:
        organization = _owner_organization(conn, user["id"])
        rows = conn.execute(
            """select j.id, j.user_id, j.state, j.requested_at, j.decision_role,
                      p.full_name, p.phone
               from public.join_requests j join public.profiles p on p.user_id=j.user_id
               where j.organization_id=%s order by j.requested_at desc limit 100""", (organization,),
        ).fetchall()
    return {"requests": [{**row, "id": str(row["id"]), "user_id": str(row["user_id"])} for row in rows]}


class Decision(BaseModel):
    decision: str = Field(pattern="^(approve|reject)$")
    role: str | None = None


@router.post("/join-requests/{request_id}/decision")
def decide(request_id: UUID, payload: Decision, user=Depends(_user)):
    if (payload.decision == "approve" and payload.role is not None and payload.role not in PERSONNEL_ROLES) or (payload.decision == "reject" and payload.role is not None):
        raise HTTPException(422, "Select a valid personnel role or leave unassigned when approving")
    with _database() as conn:
        organization = _owner_organization(conn, user["id"])
        row = conn.execute(
            """select j.* from public.join_requests j
               join public.memberships m on m.user_id=j.user_id and m.organization_id=j.organization_id
               where j.id=%s and j.organization_id=%s and m.active for update of j, m""",
            (request_id, organization),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Join request not found")
        if str(row["user_id"]) == user["id"]:
            raise HTTPException(403, "Owners cannot decide their own request")
        previous = conn.execute(
            "select decision, role from public.join_request_decisions where request_id=%s", (request_id,)
        ).fetchone()
        if previous:
            if previous["decision"] != payload.decision or previous["role"] != payload.role:
                raise HTTPException(409, "This request has a different recorded decision")
        else:
            if row["state"] != "pending":
                raise HTTPException(409, "This request is no longer pending")
            conn.execute(
                "insert into public.join_request_decisions(request_id,actor_id,decision,role) values (%s,%s,%s,%s)",
                (request_id, user["id"], payload.decision, payload.role),
            )
            if payload.decision == "reject":
                conn.execute(
                    "update public.memberships set state='rejected', updated_at=now() where user_id=%s and state='pending'",
                    (row["user_id"],),
                )
                conn.execute(
                    "update public.join_requests set state='rejected', decided_by=%s, decided_at=now() where id=%s",
                    (user["id"], request_id),
                )
            else:
                conn.execute(
                    "update public.memberships set state='approval_pending', role=%s, updated_at=now() where user_id=%s and state='pending'",
                    (payload.role, row["user_id"]),
                )
                conn.execute(
                    "update public.join_requests set state='approval_pending', decision_role=%s, decided_by=%s, decided_at=now() where id=%s",
                    (payload.role, user["id"], request_id),
                )
    if payload.decision == "approve":
        # Fetch current target metadata through Admin before merging application role.
        target = _admin_user(str(row["user_id"]))
        _assert_confirmed_active(target)
        _role_metadata(str(row["user_id"]), payload.role, target)
        with _database() as conn:
            conn.execute(
                "update public.memberships set state='approved_unassigned', updated_at=now() where user_id=%s and state='approval_pending' and (role is not distinct from %s)",
                (row["user_id"], payload.role),
            )
            conn.execute(
                "update public.join_requests set state='approved' where id=%s and state='approval_pending' and (decision_role is not distinct from %s)",
                (request_id, payload.role),
            )
    return {"id": str(request_id), "state": "approved_unassigned" if payload.decision == "approve" else "rejected"}


class JoinRequestReapply(BaseModel):
    organization_id: UUID


@router.post("/join-requests/reapply")
def reapply_join_request(payload: JoinRequestReapply, user=Depends(_user)):
    user_id = user["id"]
    with _database() as conn:
        conn.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", (user_id,))
        member = conn.execute(
            """select m.organization_id, m.state, m.role, m.active, p.intent_kind
               from public.memberships m
               join public.profiles p on p.user_id = m.user_id
               where m.user_id = %s
               for update of m""",
            (user_id,),
        ).fetchone()
        if not member:
            raise HTTPException(404, "Account profile is not initialized yet")
        if (
            not member["active"]
            or member["state"] == "deactivated"
            or member["role"] is not None
            or member["intent_kind"] != "personnel"
        ):
            raise HTTPException(403, "Only rejected personnel accounts can reapply")
        if member["state"] != "rejected":
            raise HTTPException(409, "You can only reapply after a join request is declined")

        open_request = conn.execute(
            """select 1 from public.join_requests
               where user_id = %s and state in ('pending', 'approval_pending')
               limit 1""",
            (user_id,),
        ).fetchone()
        if open_request:
            raise HTTPException(409, "A join request is already pending review")

        target_org = conn.execute(
            "select id from public.organizations where id = %s and state = 'active'",
            (payload.organization_id,),
        ).fetchone()
        if not target_org:
            raise HTTPException(409, "This organization is not available")

        conn.execute(
            """update public.memberships
               set organization_id = %s, state = 'pending', role = null, updated_at = now()
               where user_id = %s and state = 'rejected' and role is null and active""",
            (target_org["id"], user_id),
        )
        conn.execute(
            "insert into public.join_requests(user_id, organization_id, state) values (%s, %s, 'pending')",
            (user_id, target_org["id"]),
        )
        return _status(conn, user_id)


def _admin_user(user_id):
    url, _, _ = _configuration()
    key = os.getenv("SUPABASE_SECRET_KEY", "")
    if not key:
        raise HTTPException(503, "Role administration is not configured")
    try:
        response = _http_get(
            f"{url}/auth/v1/admin/users/{user_id}",
            headers={"apikey": key}, timeout=5,
        )
    except httpx.RequestError as exc:
        raise HTTPException(503, "Role administration is unavailable") from exc
    if response.status_code != 200:
        raise HTTPException(503, "Role administration is unavailable")
    try:
        body = response.json()
        target = body.get("user", body)
        if not isinstance(target, dict) or target.get("id") != user_id:
            raise ValueError("admin user mismatch")
        return target
    except (ValueError, AttributeError) as exc:
        raise HTTPException(503, "Role administration response is invalid") from exc


class EmailRegistrationCheckRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        cleaned = value.strip()
        if not EMAIL_RE.fullmatch(cleaned):
            raise ValueError("Enter a valid email address")
        return cleaned


def is_email_registered(conn, email: str) -> bool:
    """Return True when a non-deleted Supabase Auth account already uses this email."""
    normalized = email.strip().lower()
    row = conn.execute(
        """select 1
           from auth.users
           where lower(email) = %s
             and deleted_at is null
           limit 1""",
        (normalized,),
    ).fetchone()
    return row is not None


def _enforce_email_check_rate_limit(request: Request) -> None:
    forwarded = request.headers.get("x-forwarded-for", "")
    client_ip = (
        forwarded.split(",")[0].strip()
        if forwarded
        else (request.client.host if request.client else "unknown")
    )
    now = time.monotonic()
    cutoff = now - _EMAIL_CHECK_WINDOW_SECONDS
    with _EMAIL_CHECK_LOCK:
        bucket = _EMAIL_CHECK_ATTEMPTS.setdefault(client_ip, deque())
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= _EMAIL_CHECK_MAX_ATTEMPTS:
            retry_after = max(1, int(bucket[0] + _EMAIL_CHECK_WINDOW_SECONDS - now))
            raise HTTPException(
                429,
                "Too many email checks. Wait a minute before trying again.",
                headers={"Retry-After": str(retry_after)},
            )
        bucket.append(now)


@router.post("/public/registration-email-check")
def check_registration_email(
    body: EmailRegistrationCheckRequest,
    request: Request,
):
    _enforce_email_check_rate_limit(request)
    with _database(read_only=True) as conn:
        registered = is_email_registered(conn, body.email)
    return {"registered": registered}
