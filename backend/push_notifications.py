"""Protected Web Push subscription management, durable retry dispatch, email fallback, and edge transition alerts."""

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import json
import logging
import math
import os
import threading
import time
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, field_validator
from pywebpush import WebPushException, webpush

from branches import _membership
from customer_notifications import (
    _resolve_email_logo_url,
    build_operator_alert_email,
    send_transactional_email,
)
from lpg_operations import (
    _gas_interpretation_from_observation,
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
from notifications import PERMITTED_ROLES
from onboarding import _database, _user

router = APIRouter()
logger = logging.getLogger(__name__)

_DEFERRED_PUSH_PLAN: ContextVar["PushDispatchPlan | None"] = ContextVar(
    "_DEFERRED_PUSH_PLAN", default=None
)
_RETRY_SWEEP_LOCK = threading.Lock()
_LAST_RETRY_SWEEP_MONOTONIC = 0.0
_RETRY_SWEEP_MIN_INTERVAL_SECONDS = 60.0
_MAINT_PUSH_SWEEP_LOCK = threading.Lock()
_LAST_MAINT_PUSH_SWEEP_MONOTONIC = 0.0
_MAINT_PUSH_SWEEP_MIN_INTERVAL_SECONDS = 900.0
_STATE_WRITE_REFRESH_SECONDS = 300.0
_LPG_NOISE_ALERT_COOLDOWN_SECONDS = 300.0
_LPG_NOISE_ALERT_KINDS = frozenset({"lpg_low", "lpg_critical", "lpg_scale_fault"})
_LPG_ALERT_COOLDOWN_LOCK = threading.Lock()
_LPG_ALERT_LAST_SENT_MONOTONIC: dict[tuple[str, str], float] = {}

PUSH_ALERT_PREF_KEYS: tuple[str, ...] = (
    "machine_cycle_complete",
    "machine_fault",
    "customer_reports",
    "maintenance_schedule",
    "lpg_gas_leak",
    "lpg_low_tank",
    "lpg_scale_fault",
    "maintenance_activity",
)

PUSH_PREF_KEY_TO_KINDS: dict[str, tuple[str, ...]] = {
    "machine_cycle_complete": ("machine_completed",),
    "machine_fault": ("machine_fault",),
    "customer_reports": ("customer_report",),
    "maintenance_schedule": ("machine_maintenance_due",),
    "lpg_gas_leak": ("lpg_gas_warning", "lpg_gas_critical"),
    "lpg_low_tank": ("lpg_low", "lpg_critical"),
    "lpg_scale_fault": ("lpg_scale_fault",),
    "maintenance_activity": ("machine_maintenance", "machine_online", "lpg_maintenance", "lpg_online"),
}

PUSH_KIND_TO_PREF_KEY: dict[str, str] = {
    kind: key for key, kinds in PUSH_PREF_KEY_TO_KINDS.items() for kind in kinds
}

CUSTOMER_REPORT_CATEGORY_LABELS: dict[str, str] = {
    "machine_stopped": "Stopped mid-cycle",
    "payment_issue": "Payment or start failure",
    "door_locked": "Door / lid stuck",
    "leak_or_noise": "Leak or unusual noise",
    "not_heating": "Not drying / heating",
    "damaged_or_dirty": "Damaged or dirty",
    "other": "Issue reported",
}

PUSH_HTTP_TIMEOUT_SECONDS = 6
MAX_PUSH_RETRY_ATTEMPTS = 4
RETRY_BACKOFF_SECONDS = (15, 60, 180, 420)
PERMANENT_PUSH_ERROR_CODES = {400, 401, 403, 413}
PRUNE_PUSH_ERROR_CODES = {404, 410}


@dataclass
class PushDispatchPlan:
    """Deferred Web Push and opt-in email fallback tasks prepared inside a DB transaction."""

    attempt_ids: list[UUID] = field(default_factory=list)
    email_fallbacks: list[dict[str, Any]] = field(default_factory=list)

    def extend(self, other: "PushDispatchPlan | None") -> "PushDispatchPlan":
        if other is not None:
            self.attempt_ids.extend(other.attempt_ids)
            self.email_fallbacks.extend(other.email_fallbacks)
        return self

    @property
    def has_work(self) -> bool:
        return bool(self.attempt_ids or self.email_fallbacks)


@contextmanager
def deferred_push_delivery():
    """Collect push deliveries inside a DB transaction so HTTP sends run after commit."""
    plan = PushDispatchPlan()
    token = _DEFERRED_PUSH_PLAN.set(plan)
    try:
        yield plan
    finally:
        _DEFERRED_PUSH_PLAN.reset(token)


class PushSubscriptionKeys(BaseModel):
    p256dh: str = Field(min_length=8, max_length=512)
    auth: str = Field(min_length=8, max_length=256)

    @field_validator("p256dh", "auth")
    @classmethod
    def non_empty_key(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or any(ch.isspace() for ch in cleaned):
            raise ValueError("Invalid Web Push key format")
        return cleaned


def _validate_push_endpoint(value: str) -> str:
    cleaned = value.strip()
    parsed = urlsplit(cleaned)
    if parsed.scheme != "https" or not parsed.netloc or not parsed.hostname:
        raise ValueError("Push subscription endpoint must use HTTPS")
    if parsed.username or parsed.password:
        raise ValueError("Push subscription endpoint cannot include credentials")
    return cleaned


class PushSubscriptionUpsertRequest(BaseModel):
    endpoint: str = Field(min_length=12, max_length=2048)
    keys: PushSubscriptionKeys
    user_agent: str | None = Field(default=None, max_length=255)

    @field_validator("endpoint")
    @classmethod
    def check_endpoint(cls, value: str) -> str:
        return _validate_push_endpoint(value)


class PushSubscriptionDeleteRequest(BaseModel):
    endpoint: str = Field(min_length=12, max_length=2048)

    @field_validator("endpoint")
    @classmethod
    def check_endpoint(cls, value: str) -> str:
        return _validate_push_endpoint(value)


class PushPreferencesUpdateRequest(BaseModel):
    email_fallback_enabled: bool | None = None
    alert_preferences: dict[str, bool] | None = None

    @field_validator("alert_preferences")
    @classmethod
    def validate_alert_preferences(cls, value: dict[str, bool] | None) -> dict[str, bool] | None:
        if value is None:
            return None
        unknown = [key for key in value.keys() if key not in PUSH_ALERT_PREF_KEYS]
        if unknown:
            raise ValueError(f"Unsupported push alert preference key(s): {', '.join(sorted(unknown))}")
        return {key: bool(enabled) for key, enabled in value.items()}


def _allowed_pref_keys_for_role(role: str | None) -> tuple[str, ...]:
    if role == "machine_maintenance":
        return (
            "machine_cycle_complete",
            "machine_fault",
            "customer_reports",
            "maintenance_schedule",
            "maintenance_activity",
        )
    if role == "lpg_maintenance":
        return (
            "lpg_gas_leak",
            "lpg_low_tank",
            "lpg_scale_fault",
            "maintenance_activity",
        )
    return PUSH_ALERT_PREF_KEYS


def _normalize_alert_preferences(raw_prefs: Any, *, role: str | None = None) -> dict[str, bool]:
    source = raw_prefs if isinstance(raw_prefs, dict) else {}
    return {
        key: (bool(source[key]) if isinstance(source.get(key), bool) else True)
        for key in _allowed_pref_keys_for_role(role)
    }


def _user_allows_push_kind(raw_prefs: Any, kind: str) -> bool:
    pref_key = PUSH_KIND_TO_PREF_KEY.get(kind)
    if not pref_key or not isinstance(raw_prefs, dict):
        return True
    value = raw_prefs.get(pref_key)
    return True if not isinstance(value, bool) else bool(value)


def _vapid_config() -> dict[str, str] | None:
    public_key = (os.getenv("VAPID_PUBLIC_KEY") or "").strip()
    private_key = (os.getenv("VAPID_PRIVATE_KEY") or "").strip()
    subject = (os.getenv("VAPID_SUBJECT") or "mailto:ops@spinsense.local").strip()
    if not public_key or not private_key:
        return None
    return {
        "public_key": public_key,
        "private_key": private_key,
        "subject": subject or "mailto:ops@spinsense.local",
    }


def _lpg_fill_band(pct: Any) -> str | None:
    if isinstance(pct, bool) or not isinstance(pct, (int, float)) or not math.isfinite(pct):
        return None
    if pct < 5:
        return "critical"
    if pct < 15:
        return "low"
    return "normal"


def _send_web_push(
    subscription_info: dict[str, Any],
    payload_json: str,
    vapid_private_key: str,
    vapid_claims: dict[str, str],
) -> None:
    webpush(
        subscription_info=subscription_info,
        data=payload_json,
        vapid_private_key=vapid_private_key,
        vapid_claims=dict(vapid_claims),
        ttl=900,
        headers={"Urgency": "high"},
        timeout=PUSH_HTTP_TIMEOUT_SECONDS,
    )


def revoke_user_push_subscriptions(conn, user_id: UUID, organization_id: UUID) -> None:
    """Revoke active Web Push subscriptions when access/assignments are removed."""
    conn.execute(
        """update public.push_subscriptions
           set revoked_at = now()
           where user_id = %s
             and organization_id = %s
             and revoked_at is null""",
        (user_id, organization_id),
    )


def _branch_label(conn, branch_id: UUID, organization_id: UUID) -> str:
    row = conn.execute(
        "select name from public.branches where id = %s and organization_id = %s",
        (branch_id, organization_id),
    ).fetchone()
    if row and isinstance(row.get("name"), str) and row["name"].strip():
        return row["name"].strip()
    return "Branch"


def _resolve_alert_url(category: str, branch_id: UUID, alert: dict[str, Any]) -> str:
    if alert.get("kind") == "customer_report":
        return f"/branches/{branch_id}/customer-reports"
    incident_id = alert.get("incident_id")
    if incident_id:
        return f"/branches/{branch_id}/incidents/{incident_id}"
    return f"/branches/{branch_id}/{'lpg' if category == 'lpg' else 'machines'}"


def _build_push_payload_dict(
    *,
    branch_id: UUID,
    branch_name: str,
    category: str,
    alert: dict[str, Any],
) -> dict[str, Any]:
    incident_id = alert.get("incident_id")
    report_id = alert.get("report_id")
    tag = (
        f"spinsense:customer_report:{branch_id}:{report_id}"
        if alert.get("kind") == "customer_report" and report_id
        else f"spinsense:{category}:{branch_id}:{alert['source_id']}:{alert['kind']}"
    )
    return {
        "title": f"{alert['title']} | {branch_name}",
        "body": alert["detail"],
        "branch_id": str(branch_id),
        "branch_name": branch_name,
        "category": category,
        "kind": alert["kind"],
        "severity": alert["severity"],
        "incident_id": str(incident_id) if incident_id else None,
        "report_id": str(report_id) if report_id else None,
        "tag": tag,
        "url": _resolve_alert_url(category, branch_id, alert),
        "occurred_at": alert["occurred_at"],
    }


def _retry_delay_seconds(retry_count: int) -> int:
    idx = min(max(0, retry_count - 1), len(RETRY_BACKOFF_SECONDS) - 1)
    return RETRY_BACKOFF_SECONDS[idx]


def _classify_push_exception(exc: Exception, *, retry_count: int) -> tuple[str, int | None, str, int | None]:
    """Return (status, http_status, detail, backoff_seconds_or_none)."""
    if isinstance(exc, WebPushException):
        status_code = getattr(getattr(exc, "response", None), "status_code", None)
        detail = f"HTTP {status_code}" if status_code else type(exc).__name__
        if status_code in PRUNE_PUSH_ERROR_CODES:
            return "pruned", status_code, detail[:255], None
        if status_code in PERMANENT_PUSH_ERROR_CODES:
            return "failed", status_code, detail[:255], None
        if retry_count < MAX_PUSH_RETRY_ATTEMPTS:
            return "pending", status_code, detail[:255], _retry_delay_seconds(retry_count)
        return "failed", status_code, detail[:255], None

    detail = type(exc).__name__[:255]
    if retry_count < MAX_PUSH_RETRY_ATTEMPTS:
        return "pending", None, detail, _retry_delay_seconds(retry_count)
    return "failed", None, detail, None


def _deliver_email_fallback(
    conn,
    *,
    user_id: Any,
    email: str,
    full_name: str | None,
    dedup_key: str,
    branch_name: str,
    alert: dict[str, Any],
    target_path: str,
) -> bool:
    """Send at most one opt-in fallback email per (user_id, dedup_key)."""
    cleaned_email = (email or "").strip()
    if not cleaned_email:
        return False

    try:
        inserted = conn.execute(
            """insert into public.email_alert_attempts
               (user_id, dedup_key, email, status)
               values (%s, %s, %s, 'sent')
               on conflict (user_id, dedup_key) do nothing
               returning id""",
            (user_id, dedup_key, cleaned_email[:320]),
        ).fetchone()
    except Exception:
        return False

    if not inserted:
        return False

    site_url = (
        os.getenv("FRONTEND_SITE_URL", "").strip()
        or os.getenv("NEXT_PUBLIC_SITE_URL", "").strip()
    ).rstrip("/")
    full_url = f"{site_url}{target_path}" if site_url.startswith(("https://", "http://")) else None
    subject, plain_text, html_body = build_operator_alert_email(
        title=alert["title"],
        branch_name=branch_name,
        detail=alert["detail"],
        severity=alert["severity"],
        target_url=full_url,
        recipient_name=full_name,
        logo_src=_resolve_email_logo_url(),
    )
    res = send_transactional_email(
        to_email=cleaned_email,
        subject=subject,
        plain_text=plain_text,
        html_body=html_body,
        success_detail_resend="Operator alert fallback email sent via Resend.",
        success_detail_smtp="Operator alert fallback email sent via SMTP.",
    )
    status_val = res.get("status")
    db_status = "sent" if status_val == "sent" else ("skipped" if str(status_val).startswith("skipped") else "failed")
    if db_status != "sent":
        conn.execute(
            """update public.email_alert_attempts
               set status = %s, error_detail = %s
               where id = %s""",
            (db_status, str(res.get("detail") or "")[:255] or None, inserted["id"]),
        )
    return db_status == "sent"


def _find_email_fallback_operators(
    conn,
    *,
    organization_id: UUID,
    branch_id: UUID,
    category: str,
) -> list[dict[str, Any]]:
    rows = conn.execute(
        """select p.user_id,
                  p.full_name,
                  au.email,
                  coalesce(p.push_alert_preferences, '{}'::jsonb) as push_alert_preferences
           from public.profiles p
           join public.memberships m
             on m.user_id = p.user_id
            and m.organization_id = %s
           join auth.users au
             on au.id = p.user_id
            and au.deleted_at is null
            and au.email_confirmed_at is not null
           left join public.branch_assignments ba
             on ba.organization_id = m.organization_id
            and ba.branch_id = %s
            and ba.user_id = p.user_id
           left join public.branches b
             on b.id = %s
            and b.organization_id = m.organization_id
           where coalesce(p.push_email_fallback, false) = true
             and m.active = true
             and m.state = 'active'
             and (
               m.role = 'owner'
               or (
                 m.role = 'branch_manager'
                 and (ba.user_id is not null or b.primary_manager_user_id = p.user_id)
               )
               or (%s = 'machine' and m.role = 'machine_maintenance' and ba.user_id is not null)
               or (%s = 'lpg' and m.role = 'lpg_maintenance' and ba.user_id is not null)
             )""",
        (organization_id, branch_id, branch_id, category, category),
    ).fetchall()
    return [
        row
        for row in (rows or [])
        if isinstance(row, dict) and row.get("user_id") and isinstance(row.get("email"), str) and row["email"].strip()
    ]


def _dispatch_alerts_for_device(
    conn,
    *,
    organization_id: UUID,
    branch_id: UUID,
    category: str,
    alerts: list[dict[str, Any]],
    defer_delivery: bool = False,
) -> Any:
    """Enqueue and deliver deduplicated Web Push alerts + optional email fallbacks."""
    plan = _DEFERRED_PUSH_PLAN.get() if not defer_delivery else PushDispatchPlan()
    defer = defer_delivery or (plan is not None)
    if not alerts:
        return plan if defer_delivery else 0

    vapid = _vapid_config()

    recipients = (
        conn.execute(
            """select ps.id,
                      ps.user_id,
                      ps.endpoint,
                      ps.p256dh,
                      ps.auth,
                      coalesce(p.push_alert_preferences, '{}'::jsonb) as push_alert_preferences
               from public.push_subscriptions ps
               join public.memberships m
                 on m.user_id = ps.user_id
                and m.organization_id = ps.organization_id
               left join public.profiles p
                 on p.user_id = ps.user_id
               left join public.branch_assignments ba
                 on ba.organization_id = ps.organization_id
                and ba.branch_id = %s
                and ba.user_id = ps.user_id
               left join public.branches b
                 on b.id = %s
                and b.organization_id = ps.organization_id
               where ps.organization_id = %s
                 and ps.revoked_at is null
                 and m.active = true
                 and m.state = 'active'
                 and (
                   m.role = 'owner'
                   or (
                     m.role = 'branch_manager'
                     and (ba.user_id is not null or b.primary_manager_user_id = ps.user_id)
                   )
                   or (%s = 'machine' and m.role = 'machine_maintenance' and ba.user_id is not null)
                   or (%s = 'lpg' and m.role = 'lpg_maintenance' and ba.user_id is not null)
                 )""",
            (branch_id, branch_id, organization_id, category, category),
        ).fetchall()
        if vapid
        else []
    )
    email_operators = _find_email_fallback_operators(
        conn,
        organization_id=organization_id,
        branch_id=branch_id,
        category=category,
    )

    if not recipients and not email_operators:
        return plan if defer_delivery else 0

    branch_name = _branch_label(conn, branch_id, organization_id)
    sent_count = 0

    for alert in alerts:
        alert_kind = str(alert.get("kind") or "")
        eligible_recipients = [
            sub
            for sub in recipients
            if _user_allows_push_kind(sub.get("push_alert_preferences"), alert_kind)
        ]
        eligible_email_operators = [
            op
            for op in email_operators
            if _user_allows_push_kind(op.get("push_alert_preferences"), alert_kind)
        ]
        if not eligible_recipients and not eligible_email_operators:
            continue

        email_by_user = {row["user_id"]: row for row in eligible_email_operators}
        sub_users = {sub["user_id"] for sub in eligible_recipients}

        payload_dict = _build_push_payload_dict(
            branch_id=branch_id,
            branch_name=branch_name,
            category=category,
            alert=alert,
        )
        payload_json = json.dumps(payload_dict, separators=(",", ":"))
        dedup_key = f"{alert['kind']}:{alert['device_id']}:{alert['occurred_at']}"[:255]
        target_path = payload_dict["url"]

        # Operators opted into email fallback who currently have zero active push subscriptions
        for op in eligible_email_operators:
            if op["user_id"] not in sub_users:
                email_task = {
                    "user_id": op["user_id"],
                    "email": op["email"],
                    "full_name": op.get("full_name"),
                    "dedup_key": dedup_key,
                    "branch_name": branch_name,
                    "alert": alert,
                    "target_path": target_path,
                }
                if defer:
                    plan.email_fallbacks.append(email_task)
                else:
                    _deliver_email_fallback(conn, **email_task)

        if not eligible_recipients or not vapid:
            continue

        vapid_claims = {"sub": vapid["subject"]}
        user_had_push_success: dict[Any, bool] = {}
        user_attempted_push: set[Any] = set()

        for sub in eligible_recipients:
            user_id = sub["user_id"]
            if defer:
                inserted = conn.execute(
                    """insert into public.push_delivery_attempts
                       (subscription_id, dedup_key, status, payload_json, retry_count, next_retry_at)
                       values (%s, %s, 'pending', %s, 0, now())
                       on conflict (subscription_id, dedup_key) do nothing
                       returning id""",
                    (sub["id"], dedup_key, Jsonb(payload_dict)),
                ).fetchone()
                if inserted:
                    plan.attempt_ids.append(inserted["id"])
                continue

            inserted = conn.execute(
                """insert into public.push_delivery_attempts
                   (subscription_id, dedup_key, status)
                   values (%s, %s, 'sent')
                   on conflict (subscription_id, dedup_key) do nothing
                   returning id""",
                (sub["id"], dedup_key),
            ).fetchone()
            if not inserted:
                continue

            attempt_id = inserted["id"]
            user_attempted_push.add(user_id)
            sub_info = {
                "endpoint": sub["endpoint"],
                "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]},
            }
            try:
                _send_web_push(
                    sub_info,
                    payload_json,
                    vapid["private_key"],
                    vapid_claims,
                )
                conn.execute(
                    "update public.push_subscriptions set last_used_at = now() where id = %s",
                    (sub["id"],),
                )
                user_had_push_success[user_id] = True
                sent_count += 1
            except Exception as exc:
                next_status, status_code, detail, delay_s = _classify_push_exception(exc, retry_count=1)
                if next_status == "pruned":
                    conn.execute(
                        "update public.push_subscriptions set revoked_at = now() where id = %s",
                        (sub["id"],),
                    )
                if next_status == "pending" and delay_s is not None:
                    conn.execute(
                        """update public.push_delivery_attempts
                           set status = 'pending',
                               http_status = %s,
                               error_detail = %s,
                               payload_json = %s,
                               retry_count = 1,
                               next_retry_at = now() + make_interval(secs => %s),
                               last_attempt_at = now()
                           where id = %s""",
                        (status_code, detail, Jsonb(payload_dict), delay_s, attempt_id),
                    )
                else:
                    conn.execute(
                        """update public.push_delivery_attempts
                           set status = %s,
                               http_status = %s,
                               error_detail = %s,
                               last_attempt_at = now()
                           where id = %s""",
                        (next_status, status_code, detail, attempt_id),
                    )
                logger.warning("Web Push delivery failed (%s)", detail)

        if not defer:
            for user_id in user_attempted_push:
                if user_had_push_success.get(user_id):
                    continue
                op = email_by_user.get(user_id)
                if op:
                    _deliver_email_fallback(
                        conn,
                        user_id=user_id,
                        email=op["email"],
                        full_name=op.get("full_name"),
                        dedup_key=dedup_key,
                        branch_name=branch_name,
                        alert=alert,
                        target_path=target_path,
                    )

    return plan if defer_delivery else sent_count


def deliver_pending_push_attempts(
    attempt_ids: list[UUID] | None = None,
    *,
    limit: int = 50,
    email_fallbacks: list[dict[str, Any]] | None = None,
) -> int:
    """Deliver specific queued push attempts plus due retries outside ingestion locks."""
    vapid = _vapid_config()
    sent_count = 0

    if email_fallbacks:
        try:
            with _database() as conn:
                for item in email_fallbacks:
                    _deliver_email_fallback(conn, **item)
        except Exception:
            logger.warning("Opt-in email fallback pass failed", exc_info=True)

    if not vapid:
        return 0

    try:
        with _database(read_only=True) as conn:
            if attempt_ids:
                due_rows = conn.execute(
                    """select a.id, a.subscription_id, a.dedup_key, a.payload_json, a.retry_count,
                              ps.user_id, ps.organization_id, ps.endpoint, ps.p256dh, ps.auth,
                              ps.revoked_at, m.active as member_active, m.state as member_state,
                              coalesce(p.push_email_fallback, false) as push_email_fallback,
                              p.full_name, au.email
                       from public.push_delivery_attempts a
                       join public.push_subscriptions ps on ps.id = a.subscription_id
                       left join public.memberships m
                         on m.user_id = ps.user_id and m.organization_id = ps.organization_id
                       left join public.profiles p on p.user_id = ps.user_id
                       left join auth.users au
                         on au.id = ps.user_id and au.deleted_at is null and au.email_confirmed_at is not null
                       where a.status = 'pending'
                         and a.payload_json is not null
                         and (a.id = any(%s) or (a.next_retry_at is not null and a.next_retry_at <= now()))
                       order by a.attempted_at asc
                       limit %s""",
                    (attempt_ids, limit),
                ).fetchall()
            else:
                due_rows = conn.execute(
                    """select a.id, a.subscription_id, a.dedup_key, a.payload_json, a.retry_count,
                              ps.user_id, ps.organization_id, ps.endpoint, ps.p256dh, ps.auth,
                              ps.revoked_at, m.active as member_active, m.state as member_state,
                              coalesce(p.push_email_fallback, false) as push_email_fallback,
                              p.full_name, au.email
                       from public.push_delivery_attempts a
                       join public.push_subscriptions ps on ps.id = a.subscription_id
                       left join public.memberships m
                         on m.user_id = ps.user_id and m.organization_id = ps.organization_id
                       left join public.profiles p on p.user_id = ps.user_id
                       left join auth.users au
                         on au.id = ps.user_id and au.deleted_at is null and au.email_confirmed_at is not null
                       where a.status = 'pending'
                         and a.payload_json is not null
                         and a.next_retry_at is not null
                         and a.next_retry_at <= now()
                       order by a.next_retry_at asc
                       limit %s""",
                    (limit,),
                ).fetchall()
    except Exception:
        logger.warning("Could not load due Web Push attempts", exc_info=True)
        return 0

    if not due_rows:
        return 0

    vapid_claims = {"sub": vapid["subject"]}
    fallback_candidates: list[dict[str, Any]] = []

    for row in due_rows:
        attempt_id = row["id"]
        is_authorized = (
            row.get("revoked_at") is None
            and row.get("member_active") is True
            and row.get("member_state") == "active"
        )
        if not is_authorized:
            with _database() as conn:
                conn.execute(
                    """update public.push_delivery_attempts
                       set status = 'pruned',
                           error_detail = 'Subscription revoked or membership inactive',
                           payload_json = null,
                           next_retry_at = null,
                           last_attempt_at = now()
                       where id = %s""",
                    (attempt_id,),
                )
            continue

        payload_dict = row["payload_json"]
        if not isinstance(payload_dict, dict):
            continue
        payload_json = json.dumps(payload_dict, separators=(",", ":"))
        sub_info = {
            "endpoint": row["endpoint"],
            "keys": {"p256dh": row["p256dh"], "auth": row["auth"]},
        }

        try:
            _send_web_push(sub_info, payload_json, vapid["private_key"], vapid_claims)
            with _database() as conn:
                conn.execute(
                    """update public.push_delivery_attempts
                       set status = 'sent',
                           error_detail = null,
                           payload_json = null,
                           next_retry_at = null,
                           last_attempt_at = now()
                       where id = %s""",
                    (attempt_id,),
                )
                conn.execute(
                    "update public.push_subscriptions set last_used_at = now() where id = %s",
                    (row["subscription_id"],),
                )
            sent_count += 1
        except Exception as exc:
            next_attempt_num = int(row.get("retry_count") or 0) + 1
            next_status, status_code, detail, delay_s = _classify_push_exception(
                exc, retry_count=next_attempt_num
            )
            with _database() as conn:
                if next_status == "pruned":
                    conn.execute(
                        "update public.push_subscriptions set revoked_at = now() where id = %s",
                        (row["subscription_id"],),
                    )
                if next_status == "pending" and delay_s is not None:
                    conn.execute(
                        """update public.push_delivery_attempts
                           set status = 'pending',
                               http_status = %s,
                               error_detail = %s,
                               retry_count = %s,
                               next_retry_at = now() + make_interval(secs => %s),
                               last_attempt_at = now()
                           where id = %s""",
                        (status_code, detail, next_attempt_num, delay_s, attempt_id),
                    )
                else:
                    conn.execute(
                        """update public.push_delivery_attempts
                           set status = %s,
                               http_status = %s,
                               error_detail = %s,
                               retry_count = %s,
                               payload_json = null,
                               next_retry_at = null,
                               last_attempt_at = now()
                           where id = %s""",
                        (next_status, status_code, detail, next_attempt_num, attempt_id),
                    )
            if next_status in ("failed", "pruned") and row.get("push_email_fallback") and row.get("email"):
                fallback_candidates.append(row)
            logger.warning("Web Push delivery attempt %s -> %s (%s)", attempt_id, next_status, detail)

    if fallback_candidates:
        try:
            with _database() as conn:
                for row in fallback_candidates:
                    remaining = conn.execute(
                        """select 1
                           from public.push_delivery_attempts a
                           join public.push_subscriptions ps on ps.id = a.subscription_id
                           where ps.user_id = %s
                             and a.dedup_key = %s
                             and a.status in ('sent', 'pending')
                           limit 1""",
                        (row["user_id"], row["dedup_key"]),
                    ).fetchone()
                    if remaining:
                        continue
                    payload_dict = row["payload_json"] if isinstance(row["payload_json"], dict) else {}
                    title_raw = str(payload_dict.get("title") or "SpinSense Alert")
                    branch_name = str(payload_dict.get("branch_name") or "Branch")
                    title_clean = title_raw.split(" | ", 1)[0]
                    _deliver_email_fallback(
                        conn,
                        user_id=row["user_id"],
                        email=row["email"],
                        full_name=row.get("full_name"),
                        dedup_key=row["dedup_key"],
                        branch_name=branch_name,
                        alert={
                            "title": title_clean,
                            "detail": str(payload_dict.get("body") or title_clean),
                            "severity": str(payload_dict.get("severity") or "warning"),
                        },
                        target_path=str(payload_dict.get("url") or "/branches"),
                    )
        except Exception:
            logger.warning("Email fallback verification failed", exc_info=True)

    return sent_count


def dispatch_post_commit_async(
    plan: PushDispatchPlan | None = None,
    *,
    include_schedule_sweep: bool = False,
) -> None:
    """Run deferred push delivery and throttled retry/schedule sweeps in a daemon thread."""
    global _LAST_RETRY_SWEEP_MONOTONIC
    attempt_ids = list(plan.attempt_ids) if plan else []
    email_fallbacks = list(plan.email_fallbacks) if plan else []
    has_direct = bool(attempt_ids or email_fallbacks)

    now_m = time.monotonic()
    run_retry_sweep = False
    run_schedule_sweep = False

    if not has_direct:
        if not _vapid_config():
            return
        with _RETRY_SWEEP_LOCK:
            if (
                _LAST_RETRY_SWEEP_MONOTONIC == 0.0
                or now_m - _LAST_RETRY_SWEEP_MONOTONIC >= _RETRY_SWEEP_MIN_INTERVAL_SECONDS
            ):
                _LAST_RETRY_SWEEP_MONOTONIC = now_m
                run_retry_sweep = True
        if include_schedule_sweep:
            with _MAINT_PUSH_SWEEP_LOCK:
                if (
                    _LAST_MAINT_PUSH_SWEEP_MONOTONIC == 0.0
                    or now_m - _LAST_MAINT_PUSH_SWEEP_MONOTONIC >= _MAINT_PUSH_SWEEP_MIN_INTERVAL_SECONDS
                ):
                    run_schedule_sweep = True
        if not run_retry_sweep and not run_schedule_sweep:
            return
    else:
        run_retry_sweep = True
        run_schedule_sweep = include_schedule_sweep

    def _worker() -> None:
        try:
            if run_retry_sweep:
                deliver_pending_push_attempts(
                    attempt_ids=attempt_ids or None,
                    limit=50,
                    email_fallbacks=email_fallbacks or None,
                )
            if run_schedule_sweep:
                evaluate_due_maintenance_schedules_push(force=False)
        except Exception:
            logger.debug("Background Web Push worker exited cleanly after error", exc_info=True)

    threading.Thread(target=_worker, daemon=True, name="spinsense-push-dispatch").start()


def evaluate_and_dispatch_machine_state(
    conn,
    *,
    device: dict[str, Any],
    state_payload: dict[str, Any],
    sample_at: datetime,
    defer_delivery: bool = False,
) -> Any:
    """Update machine transition baseline and dispatch fault, maintenance, and recovery alerts."""
    sample_utc = _utc_dt(sample_at) or datetime.now(timezone.utc)
    sample_iso = _utc_iso(sample_utc) or sample_utc.isoformat().replace("+00:00", "Z")
    curr_state = str(state_payload.get("state") or "UNKNOWN").strip().upper()
    raw_fault = state_payload.get("fault_code")
    curr_fault = str(raw_fault).strip()[:64] if raw_fault else None

    prev = conn.execute(
        """select last_machine_state, last_fault_code, last_sample_at
           from public.device_notification_states
           where device_id = %s
           for update""",
        (device["id"],),
    ).fetchone()

    prev_sample = _utc_dt(prev.get("last_sample_at")) if isinstance(prev, dict) else None
    if prev_sample is not None and sample_utc <= prev_sample:
        return PushDispatchPlan() if defer_delivery else 0

    prev_state = prev.get("last_machine_state") if isinstance(prev, dict) else None
    prev_fault = prev.get("last_fault_code") if isinstance(prev, dict) else None
    state_changed = prev is None or prev_state != curr_state or prev_fault != curr_fault
    if (
        state_changed
        or prev_sample is None
        or (sample_utc - prev_sample).total_seconds() >= _STATE_WRITE_REFRESH_SECONDS
    ):
        conn.execute(
            """insert into public.device_notification_states
               (device_id, organization_id, branch_id, last_machine_state, last_fault_code, last_sample_at, updated_at)
               values (%s, %s, %s, %s, %s, %s, now())
               on conflict (device_id) do update set
                   last_machine_state = excluded.last_machine_state,
                   last_fault_code = excluded.last_fault_code,
                   last_sample_at = excluded.last_sample_at,
                   updated_at = now()""",
            (
                device["id"],
                device["organization_id"],
                device["branch_id"],
                curr_state,
                curr_fault,
                sample_utc,
            ),
        )
    if not state_changed:
        return PushDispatchPlan() if defer_delivery else 0

    source_id = str(device.get("source_id") or "")
    label = device.get("label") or source_id or "Machine"
    alerts: list[dict[str, Any]] = []

    if curr_state == "ERROR" and (
        prev_state != "ERROR" or (curr_fault and curr_fault != prev_fault)
    ):
        detail = (
            f"{label} reported fault {curr_fault}"
            if curr_fault
            else f"{label} entered fault state"
        )
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": source_id,
                "kind": "machine_fault",
                "severity": "negative",
                "title": "Machine fault",
                "detail": detail,
                "occurred_at": sample_iso,
            }
        )
    elif curr_state == "MAINTENANCE" and prev_state != "MAINTENANCE":
        detail = (
            f"{label} entered maintenance mode ({curr_fault})"
            if curr_fault
            else f"{label} entered maintenance mode"
        )
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": source_id,
                "kind": "machine_maintenance",
                "severity": "warning",
                "title": "Machine under maintenance",
                "detail": detail,
                "occurred_at": sample_iso,
            }
        )
    elif curr_state == "IDLE" and prev_state in ("MAINTENANCE", "ERROR"):
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": source_id,
                "kind": "machine_online",
                "severity": "positive",
                "title": "Machine back online",
                "detail": f"{label} returned to service and is online",
                "occurred_at": sample_iso,
            }
        )

    return _dispatch_alerts_for_device(
        conn,
        organization_id=device["organization_id"],
        branch_id=device["branch_id"],
        category="machine",
        alerts=alerts,
        defer_delivery=defer_delivery,
    )


def evaluate_and_dispatch_machine_maintenance_command(
    conn,
    *,
    device: dict[str, Any],
    occurred_at: datetime | None = None,
    defer_delivery: bool = False,
) -> Any:
    """Emit a maintenance alert when start_maintenance command succeeds before live state catch-up."""
    when_utc = _utc_dt(occurred_at) or datetime.now(timezone.utc)
    when_iso = _utc_iso(when_utc) or when_utc.isoformat().replace("+00:00", "Z")

    prev = conn.execute(
        """select last_machine_state
           from public.device_notification_states
           where device_id = %s
           for update""",
        (device["id"],),
    ).fetchone()
    prev_state = prev.get("last_machine_state") if isinstance(prev, dict) else None
    if prev_state == "MAINTENANCE":
        return PushDispatchPlan() if defer_delivery else 0

    conn.execute(
        """insert into public.device_notification_states
           (device_id, organization_id, branch_id, last_machine_state, updated_at)
           values (%s, %s, %s, 'MAINTENANCE', now())
           on conflict (device_id) do update set
               last_machine_state = 'MAINTENANCE',
               updated_at = now()""",
        (device["id"], device["organization_id"], device["branch_id"]),
    )

    source_id = str(device.get("source_id") or "")
    label = device.get("label") or source_id or "Machine"
    return _dispatch_alerts_for_device(
        conn,
        organization_id=device["organization_id"],
        branch_id=device["branch_id"],
        category="machine",
        alerts=[
            {
                "device_id": str(device["id"]),
                "source_id": source_id,
                "kind": "machine_maintenance",
                "severity": "warning",
                "title": "Machine under maintenance",
                "detail": f"{label} entered maintenance mode",
                "occurred_at": when_iso,
            }
        ],
        defer_delivery=defer_delivery,
    )


def evaluate_and_dispatch_lpg_maintenance_state(
    conn,
    *,
    device: dict[str, Any],
    is_maint: bool,
    occurred_at: datetime | None = None,
    session_kind: str | None = None,
    started_by: str | None = None,
    service_note: str | None = None,
    defer_delivery: bool = False,
) -> Any:
    """Transition an LPG edge node's maintenance state independently of telemetry arrival."""
    when_utc = _utc_dt(occurred_at) or datetime.now(timezone.utc)
    when_iso = _utc_iso(when_utc) or when_utc.isoformat().replace("+00:00", "Z")
    target_maint = bool(is_maint)

    prev = conn.execute(
        """select last_maintenance_mode
           from public.device_notification_states
           where device_id = %s
           for update""",
        (device["id"],),
    ).fetchone()
    prev_maint = bool(prev["last_maintenance_mode"]) if isinstance(prev, dict) else False

    if prev is None and not target_maint:
        conn.execute(
            """insert into public.device_notification_states
               (device_id, organization_id, branch_id, last_maintenance_mode, updated_at)
               values (%s, %s, %s, false, now())
               on conflict (device_id) do nothing""",
            (device["id"], device["organization_id"], device["branch_id"]),
        )
        return PushDispatchPlan() if defer_delivery else 0

    if prev is not None and target_maint == prev_maint:
        return PushDispatchPlan() if defer_delivery else 0

    conn.execute(
        """insert into public.device_notification_states
           (device_id, organization_id, branch_id, last_maintenance_mode, updated_at)
           values (%s, %s, %s, %s, now())
           on conflict (device_id) do update set
               last_maintenance_mode = excluded.last_maintenance_mode,
               updated_at = now()""",
        (device["id"], device["organization_id"], device["branch_id"], target_maint),
    )

    source_id = str(device.get("source_id") or "")
    label = device.get("label") or source_id or "LPG edge node"
    alerts: list[dict[str, Any]] = []

    if target_maint and not prev_maint:
        action_word = "tank swap" if session_kind == "tank_swap" else "maintenance mode"
        detail = f"{label} entered {action_word}"
        if started_by and str(started_by).strip():
            detail = f"{detail} ({str(started_by).strip()})"
        if service_note and str(service_note).strip():
            detail = f"{detail} — {str(service_note).strip()}"
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": source_id,
                "kind": "lpg_maintenance",
                "severity": "warning",
                "title": "LPG edge node under maintenance",
                "detail": detail[:240],
                "occurred_at": when_iso,
            }
        )
    elif not target_maint and prev_maint:
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": source_id,
                "kind": "lpg_online",
                "severity": "positive",
                "title": "LPG edge node back online",
                "detail": f"{label} returned to service and is online",
                "occurred_at": when_iso,
            }
        )

    if alerts:
        now_m = time.monotonic()
        filtered_alerts: list[dict[str, Any]] = []
        with _LPG_ALERT_COOLDOWN_LOCK:
            for item in alerts:
                kind = str(item.get("kind") or "")
                if kind in _LPG_NOISE_ALERT_KINDS:
                    key = (str(device["id"]), kind)
                    last_sent = _LPG_ALERT_LAST_SENT_MONOTONIC.get(key)
                    if last_sent is not None and (now_m - last_sent) < _LPG_NOISE_ALERT_COOLDOWN_SECONDS:
                        continue
                    _LPG_ALERT_LAST_SENT_MONOTONIC[key] = now_m
                filtered_alerts.append(item)
        alerts = filtered_alerts

    return _dispatch_alerts_for_device(
        conn,
        organization_id=device["organization_id"],
        branch_id=device["branch_id"],
        category="lpg",
        alerts=alerts,
        defer_delivery=defer_delivery,
    )


def evaluate_and_dispatch_lpg_observation(
    conn,
    *,
    device: dict[str, Any],
    observation: dict[str, Any] | None,
    gas_info: dict[str, Any],
    defer_delivery: bool = False,
) -> Any:
    """Update LPG transition baseline and dispatch maintenance, fuel, and gas alerts."""
    if not observation:
        return PushDispatchPlan() if defer_delivery else 0

    sample_utc = _utc_dt(
        datetime.fromisoformat(observation["sample_at"].replace("Z", "+00:00"))
        if observation.get("sample_at")
        else None
    )
    if sample_utc is None:
        return PushDispatchPlan() if defer_delivery else 0
    sample_iso = observation["sample_at"]

    quality = observation.get("quality") if isinstance(observation.get("quality"), dict) else {}
    values = observation.get("values") if isinstance(observation.get("values"), dict) else {}
    fresh = observation.get("freshness") == "fresh"
    live_ok = observation.get("freshness") in ("fresh", "stale")
    device_status = str(device.get("status") or "active").strip().lower()
    is_maint = device_status == "maintenance" or bool(
        live_ok
        and quality.get("maintenance_mode") is True
    )
    lpg_cfg = device.get("lpg_config") if isinstance(device.get("lpg_config"), dict) else None
    effective_gas_info = (
        _gas_interpretation_from_observation(observation, lpg_cfg)
        if lpg_cfg is not None and gas_info.get("ppm_calibrated")
        else gas_info
    )
    curr_band = _resolve_low_lpg_band(values, lpg_cfg) if (live_ok and not is_maint) else None
    ppm_calibrated = bool(effective_gas_info.get("ppm_calibrated"))
    raw_gas_cond = effective_gas_info.get("gas_condition") if (fresh and ppm_calibrated) else None
    curr_gas = str(raw_gas_cond) if raw_gas_cond in ("normal", "warning", "critical") else None
    curr_scale_fault = bool(
        fresh
        and not is_maint
        and (quality.get("weight_valid") is False or quality.get("scale_fault") is True)
    )

    prev = conn.execute(
        """select last_lpg_band, last_gas_condition, last_maintenance_mode, last_scale_fault, last_sample_at
           from public.device_notification_states
           where device_id = %s
           for update""",
        (device["id"],),
    ).fetchone()

    prev_sample = _utc_dt(prev["last_sample_at"]) if prev else None
    if prev_sample is not None and sample_utc <= prev_sample:
        return PushDispatchPlan() if defer_delivery else 0

    prev_band = prev["last_lpg_band"] if prev else None
    prev_gas = prev["last_gas_condition"] if prev else None
    prev_maint = bool(prev["last_maintenance_mode"]) if prev else False
    prev_scale_fault = bool(prev.get("last_scale_fault")) if isinstance(prev, dict) else False

    next_band = curr_band if curr_band is not None else prev_band
    next_gas = curr_gas if curr_gas is not None else prev_gas
    next_scale_fault = curr_scale_fault if live_ok else prev_scale_fault
    state_changed = (
        prev is None
        or next_band != prev_band
        or next_gas != prev_gas
        or is_maint != prev_maint
        or next_scale_fault != prev_scale_fault
    )

    if (
        state_changed
        or prev_sample is None
        or (sample_utc - prev_sample).total_seconds() >= _STATE_WRITE_REFRESH_SECONDS
    ):
        conn.execute(
            """insert into public.device_notification_states
               (device_id, organization_id, branch_id, last_lpg_band, last_gas_condition, last_maintenance_mode, last_scale_fault, last_sample_at, updated_at)
               values (%s, %s, %s, %s, %s, %s, %s, %s, now())
               on conflict (device_id) do update set
                   last_lpg_band = excluded.last_lpg_band,
                   last_gas_condition = excluded.last_gas_condition,
                   last_maintenance_mode = excluded.last_maintenance_mode,
                   last_scale_fault = excluded.last_scale_fault,
                   last_sample_at = excluded.last_sample_at,
                   updated_at = now()""",
            (
                device["id"],
                device["organization_id"],
                device["branch_id"],
                next_band,
                next_gas,
                is_maint,
                next_scale_fault,
                sample_utc,
            ),
        )
    if not state_changed:
        return PushDispatchPlan() if defer_delivery else 0

    label = device.get("label") or device["source_id"]
    alerts: list[dict[str, Any]] = []

    if is_maint and not prev_maint:
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": device["source_id"],
                "kind": "lpg_maintenance",
                "severity": "warning",
                "title": "LPG edge node under maintenance",
                "detail": f"{label} is undergoing maintenance",
                "occurred_at": sample_iso,
            }
        )
    elif not is_maint and prev_maint and live_ok:
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": device["source_id"],
                "kind": "lpg_online",
                "severity": "positive",
                "title": "LPG edge node back online",
                "detail": f"{label} returned to service and is online",
                "occurred_at": sample_iso,
            }
        )

    pct = values.get("lpg_percent")
    weight_kg = values.get("lpg_weight_kg")
    has_weight = isinstance(weight_kg, (int, float)) and math.isfinite(weight_kg)
    using_weight_cfg = bool(
        isinstance(lpg_cfg, dict)
        and (lpg_cfg.get("low_lpg_warn_kg") is not None or lpg_cfg.get("low_lpg_crit_kg") is not None)
    )
    if live_ok and not is_maint and curr_band in ("critical", "low"):
        detail_val = (
            f"{label} at {weight_kg:.2f} kg remaining"
            if (using_weight_cfg and has_weight)
            else (
                f"{label} at {pct:.1f}% remaining"
                if isinstance(pct, (int, float)) and math.isfinite(pct)
                else f"{label} below configured LPG threshold"
            )
        )
        if curr_band == "critical" and prev_band != "critical":
            alerts.append(
                {
                    "device_id": str(device["id"]),
                    "source_id": device["source_id"],
                    "kind": "lpg_critical",
                    "severity": "negative",
                    "title": "LPG gas critically low",
                    "detail": detail_val,
                    "occurred_at": sample_iso,
                }
            )
        elif curr_band == "low" and prev_band not in ("low", "critical"):
            alerts.append(
                {
                    "device_id": str(device["id"]),
                    "source_id": device["source_id"],
                    "kind": "lpg_low",
                    "severity": "warning",
                    "title": "LPG gas level low",
                    "detail": detail_val,
                    "occurred_at": sample_iso,
                }
            )

    est_ppm = effective_gas_info.get("estimated_ppm")
    if curr_gas == "critical" and prev_gas != "critical":
        detail = (
            f"{label} estimated {est_ppm:.0f} ppm (MQ-6)"
            if isinstance(est_ppm, (int, float))
            else f"{label} detected dangerous LPG gas levels"
        )
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": device["source_id"],
                "kind": "lpg_gas_critical",
                "severity": "negative",
                "title": "LPG gas leak critical",
                "detail": detail,
                "occurred_at": sample_iso,
            }
        )
    elif curr_gas == "warning" and prev_gas not in ("warning", "critical"):
        detail = (
            f"{label} estimated {est_ppm:.0f} ppm (MQ-6)"
            if isinstance(est_ppm, (int, float))
            else f"{label} detected elevated LPG gas levels"
        )
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": device["source_id"],
                "kind": "lpg_gas_warning",
                "severity": "warning",
                "title": "LPG gas elevated",
                "detail": detail,
                "occurred_at": sample_iso,
            }
        )

    if curr_scale_fault and not prev_scale_fault:
        scale_detail = (
            f"{label} reported negative scale reading; check tare or load cell"
            if quality.get("scale_fault_reason") == "negative_weight"
            else f"{label} reported an invalid scale reading; check wiring or tare"
        )
        alerts.append(
            {
                "device_id": str(device["id"]),
                "source_id": device["source_id"],
                "kind": "lpg_scale_fault",
                "severity": "warning",
                "title": "LPG scale fault",
                "detail": scale_detail,
                "occurred_at": sample_iso,
            }
        )

    if alerts:
        now_m = time.monotonic()
        filtered_alerts: list[dict[str, Any]] = []
        with _LPG_ALERT_COOLDOWN_LOCK:
            for item in alerts:
                kind = str(item.get("kind") or "")
                if kind in _LPG_NOISE_ALERT_KINDS:
                    key = (str(device["id"]), kind)
                    last_sent = _LPG_ALERT_LAST_SENT_MONOTONIC.get(key)
                    if last_sent is not None and (now_m - last_sent) < _LPG_NOISE_ALERT_COOLDOWN_SECONDS:
                        continue
                    _LPG_ALERT_LAST_SENT_MONOTONIC[key] = now_m
                filtered_alerts.append(item)
        alerts = filtered_alerts

    return _dispatch_alerts_for_device(
        conn,
        organization_id=device["organization_id"],
        branch_id=device["branch_id"],
        category="lpg",
        alerts=alerts,
        defer_delivery=defer_delivery,
    )


def evaluate_and_dispatch_customer_report(
    conn,
    *,
    organization_id: UUID,
    branch_id: UUID,
    report: dict[str, Any],
    defer_delivery: bool = False,
) -> Any:
    """Emit a safe non-PII machine-domain alert when a new customer problem report arrives."""
    report_id = str(report.get("id") or "")
    source_id = str(report.get("source_id") or report_id or "machine")
    asset_name = str(report.get("asset_name") or source_id or "Machine").strip()
    ref_code = str(report.get("reference_code") or "RPT").strip()
    category_key = str(report.get("category") or "other").strip().lower()
    cat_label = CUSTOMER_REPORT_CATEGORY_LABELS.get(category_key, category_key.replace("_", " ").capitalize())
    created_utc = _utc_dt(report.get("created_at")) or datetime.now(timezone.utc)
    occurred_iso = _utc_iso(created_utc) or created_utc.isoformat().replace("+00:00", "Z")

    alert = {
        "device_id": report_id,
        "report_id": report_id,
        "source_id": source_id,
        "kind": "customer_report",
        "severity": "warning",
        "title": "Customer report received",
        "detail": f"{asset_name} — {cat_label} ({ref_code})",
        "occurred_at": occurred_iso,
    }
    return _dispatch_alerts_for_device(
        conn,
        organization_id=organization_id,
        branch_id=branch_id,
        category="machine",
        alerts=[alert],
        defer_delivery=defer_delivery,
    )


def evaluate_and_dispatch_machine_cycle(
    conn,
    *,
    device: dict[str, Any],
    cycle: Any,
    is_test_run: bool = False,
    defer_delivery: bool = False,
) -> Any:
    """Emit Web Push when a fresh machine cycle completes within the live freshness window."""
    outcome = (getattr(cycle, "outcome", None) or "").strip().lower()
    if outcome != "completed":
        return PushDispatchPlan() if defer_delivery else 0

    finished_utc = _utc_dt(getattr(cycle, "finished_at", None))
    if finished_utc is None:
        return PushDispatchPlan() if defer_delivery else 0

    now_utc = datetime.now(timezone.utc)
    if finished_utc < now_utc - timedelta(minutes=10):
        return PushDispatchPlan() if defer_delivery else 0

    finished_iso = _utc_iso(finished_utc) or finished_utc.isoformat().replace("+00:00", "Z")
    source_id = str(device.get("source_id") or "")
    label = str(device.get("label") or source_id or "Machine").strip()
    program = str(getattr(cycle, "program_id", None) or getattr(cycle, "program", None) or "").strip()
    running_seconds = int(getattr(cycle, "running_seconds", 0) or 0)
    title = "Test run completed" if is_test_run else "Cycle completed"
    prefix = f"Test run with {label}" if is_test_run else label
    detail = (
        f"{prefix} finished {program} ({running_seconds} s)"
        if program
        else f"{prefix} finished ({running_seconds} s)"
    )

    alert = {
        "device_id": str(device["id"]),
        "source_id": source_id,
        "kind": "machine_completed",
        "severity": "positive",
        "title": title,
        "detail": detail,
        "occurred_at": finished_iso,
    }
    return _dispatch_alerts_for_device(
        conn,
        organization_id=device["organization_id"],
        branch_id=device["branch_id"],
        category="machine",
        alerts=[alert],
        defer_delivery=defer_delivery,
    )


def evaluate_due_maintenance_schedules_push(*, force: bool = False) -> int:
    """Emit once-per-day Web Push alerts for active branches with due maintenance schedules."""
    global _LAST_MAINT_PUSH_SWEEP_MONOTONIC
    if not _vapid_config():
        return 0

    now_m = time.monotonic()
    with _MAINT_PUSH_SWEEP_LOCK:
        if not force and now_m - _LAST_MAINT_PUSH_SWEEP_MONOTONIC < _MAINT_PUSH_SWEEP_MIN_INTERVAL_SECONDS:
            return 0
        _LAST_MAINT_PUSH_SWEEP_MONOTONIC = now_m

    sent_total = 0
    today = datetime.now(BUSINESS_TIMEZONE).date()
    today_iso = today.isoformat()

    rolled_to_persist: list[tuple[UUID, UUID, list[dict[str, Any]]]] = []
    try:
        with _database() as conn:
            branches = conn.execute(
                """select id, organization_id, name, maintenance_schedules
                   from public.branches
                   where service_status = 'open'
                     and jsonb_array_length(coalesce(maintenance_schedules, '[]'::jsonb)) > 0"""
            ).fetchall()
            for branch in branches or []:
                raw_schedules = branch.get("maintenance_schedules")
                rolled, changed = advance_schedule_entries(
                    raw_schedules if isinstance(raw_schedules, list) else [],
                    today,
                )
                if changed:
                    rolled_to_persist.append((branch["organization_id"], branch["id"], rolled))
                due_entries = [entry for entry in rolled if entry.get("next_due_date") == today_iso]
                if not due_entries:
                    continue
                device_rows = conn.execute(
                    """select source_id, label
                       from public.devices
                       where organization_id = %s
                         and branch_id = %s
                         and status = 'active'""",
                    (branch["organization_id"], branch["id"]),
                ).fetchall()
                labels_map = {
                    str(r["source_id"]): str(r.get("label") or r["source_id"])
                    for r in (device_rows or [])
                    if isinstance(r, dict) and r.get("source_id")
                }
                due_alerts = []
                for entry in due_entries:
                    interval_text = format_interval_label(int(entry["interval_days"])).lower()
                    sids = [str(sid) for sid in (entry.get("machine_source_ids") or [])]
                    target_labels = [labels_map.get(sid, sid) for sid in sids] or ["Branch machines"]
                    due_alerts.append(
                        {
                            "device_id": f"maint-due:{branch['id']}:{entry['id']}",
                            "source_id": str(entry["id"]),
                            "kind": "machine_maintenance_due",
                            "severity": "warning",
                            "title": "Maintenance schedule due",
                            "detail": (
                                f"Scheduled {interval_text} maintenance is due today "
                                f"({today_iso}) for {', '.join(target_labels)}."
                            ),
                            "occurred_at": today_iso,
                        }
                    )
                if due_alerts:
                    sent_total += int(
                        _dispatch_alerts_for_device(
                            conn,
                            organization_id=branch["organization_id"],
                            branch_id=branch["id"],
                            category="machine",
                            alerts=due_alerts,
                            defer_delivery=False,
                        )
                        or 0
                    )
        for org_id, b_id, rolled_entries in rolled_to_persist:
            persist_rolled_schedules(org_id, b_id, rolled_entries)
    except Exception:
        logger.debug("Due maintenance schedule push sweep failed", exc_info=True)
    return sent_total


@router.get("/push/public-key")
def get_push_public_key(user=Depends(_user)):
    with _database(read_only=True) as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active" or member["role"] not in PERMITTED_ROLES:
            raise HTTPException(403, "An active operator membership is required")

    vapid = _vapid_config()
    if not vapid:
        return {"configured": False, "public_key": None}
    return {"configured": True, "public_key": vapid["public_key"]}


@router.get("/push/preferences")
def get_push_preferences(user=Depends(_user)):
    with _database(read_only=True) as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active" or member["role"] not in PERMITTED_ROLES:
            raise HTTPException(403, "An active operator membership is required")
        row = conn.execute(
            """select coalesce(p.push_email_fallback, false) as push_email_fallback,
                      coalesce(p.push_alert_preferences, '{}'::jsonb) as push_alert_preferences,
                      au.email
               from public.profiles p
               left join auth.users au
                 on au.id = p.user_id and au.deleted_at is null
               where p.user_id = %s""",
            (user["id"],),
        ).fetchone()
    role = str(member["role"])
    return {
        "email_fallback_enabled": bool(row.get("push_email_fallback")) if isinstance(row, dict) else False,
        "email": row.get("email") if isinstance(row, dict) else None,
        "role": role,
        "alert_preferences": _normalize_alert_preferences(
            row.get("push_alert_preferences") if isinstance(row, dict) else None,
            role=role,
        ),
    }


@router.patch("/push/preferences")
def update_push_preferences(body: PushPreferencesUpdateRequest, user=Depends(_user)):
    if body.email_fallback_enabled is None and body.alert_preferences is None:
        raise HTTPException(422, "Provide at least one preference field to update")

    with _database() as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active" or member["role"] not in PERMITTED_ROLES:
            raise HTTPException(403, "An active operator membership is required")
        role = str(member["role"])
        allowed_keys = set(_allowed_pref_keys_for_role(role))
        prefs_patch = (
            {
                key: bool(enabled)
                for key, enabled in body.alert_preferences.items()
                if key in allowed_keys
            }
            if body.alert_preferences is not None
            else {}
        )
        row = conn.execute(
            """update public.profiles
               set push_email_fallback = coalesce(%s, push_email_fallback),
                   push_alert_preferences = coalesce(push_alert_preferences, '{}'::jsonb) || %s
               where user_id = %s
               returning push_email_fallback, push_alert_preferences""",
            (
                bool(body.email_fallback_enabled)
                if body.email_fallback_enabled is not None
                else None,
                Jsonb(prefs_patch),
                user["id"],
            ),
        ).fetchone()
    if not row:
        raise HTTPException(404, "Operator profile not found")
    return {
        "email_fallback_enabled": bool(row["push_email_fallback"]),
        "role": role,
        "alert_preferences": _normalize_alert_preferences(
            row.get("push_alert_preferences"),
            role=role,
        ),
    }


@router.post("/push/subscriptions")
def upsert_push_subscription(body: PushSubscriptionUpsertRequest, user=Depends(_user)):
    with _database() as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active" or member["role"] not in PERMITTED_ROLES:
            raise HTTPException(403, "An active operator membership is required")

        # Prevent stale cross-user notifications if operators switch accounts on one browser.
        conn.execute(
            """update public.push_subscriptions
               set revoked_at = now()
               where endpoint = %s
                 and user_id <> %s
                 and revoked_at is null""",
            (body.endpoint, user["id"]),
        )

        row = conn.execute(
            """insert into public.push_subscriptions
               (user_id, organization_id, endpoint, p256dh, auth, user_agent, revoked_at)
               values (%s, %s, %s, %s, %s, %s, null)
               on conflict (user_id, endpoint) do update set
                   organization_id = excluded.organization_id,
                   p256dh = excluded.p256dh,
                   auth = excluded.auth,
                   user_agent = coalesce(excluded.user_agent, public.push_subscriptions.user_agent),
                   revoked_at = null
               returning id""",
            (
                user["id"],
                member["organization_id"],
                body.endpoint,
                body.keys.p256dh,
                body.keys.auth,
                body.user_agent,
            ),
        ).fetchone()

    return {"saved": True, "subscription_id": str(row["id"])}


@router.delete("/push/subscriptions")
def delete_push_subscription(body: PushSubscriptionDeleteRequest, user=Depends(_user)):
    with _database() as conn:
        conn.execute(
            """update public.push_subscriptions
               set revoked_at = now()
               where user_id = %s
                 and endpoint = %s
                 and revoked_at is null""",
            (user["id"], body.endpoint),
        )
    return {"revoked": True}


@router.post("/push/test")
def send_test_push(user=Depends(_user)):
    """Deliver a live diagnostic Web Push (and optional email fallback) to the caller."""
    vapid = _vapid_config()
    if not vapid:
        raise HTTPException(503, "Web Push keys are not configured on this server")

    with _database(read_only=True) as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active" or member["role"] not in PERMITTED_ROLES:
            raise HTTPException(403, "An active operator membership is required")

        subs = conn.execute(
            """select id, endpoint, p256dh, auth, user_agent
               from public.push_subscriptions
               where user_id = %s
                 and organization_id = %s
                 and revoked_at is null
               order by created_at desc""",
            (user["id"], member["organization_id"]),
        ).fetchall()

        pref_row = conn.execute(
            """select coalesce(p.push_email_fallback, false) as push_email_fallback,
                      p.full_name,
                      au.email
               from public.profiles p
               left join auth.users au
                 on au.id = p.user_id and au.deleted_at is null
               where p.user_id = %s""",
            (user["id"],),
        ).fetchone()

    now_iso = _utc_iso(datetime.now(timezone.utc)) or ""
    payload_json = json.dumps(
        {
            "title": "SpinSense Test Alert",
            "body": "Notifications are active on this device for faults, LPG warnings, and maintenance changes.",
            "category": "machine",
            "kind": "push_test",
            "severity": "positive",
            "tag": "spinsense:test",
            "url": "/account",
            "occurred_at": now_iso,
        },
        separators=(",", ":"),
    )

    vapid_claims = {"sub": vapid["subject"]}
    results: list[dict[str, Any]] = []
    sent = 0
    failed = 0
    pruned = 0

    for sub in subs:
        sub_info = {
            "endpoint": sub["endpoint"],
            "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]},
        }
        try:
            _send_web_push(sub_info, payload_json, vapid["private_key"], vapid_claims)
            with _database() as conn:
                conn.execute(
                    "update public.push_subscriptions set last_used_at = now() where id = %s",
                    (sub["id"],),
                )
            sent += 1
            results.append(
                {
                    "subscription_id": str(sub["id"]),
                    "user_agent": sub.get("user_agent"),
                    "status": "sent",
                    "http_status": 201,
                    "detail": "Delivered to push service",
                }
            )
        except Exception as exc:
            next_status, status_code, detail, _ = _classify_push_exception(
                exc, retry_count=MAX_PUSH_RETRY_ATTEMPTS
            )
            if next_status == "pruned":
                with _database() as conn:
                    conn.execute(
                        "update public.push_subscriptions set revoked_at = now() where id = %s",
                        (sub["id"],),
                    )
                pruned += 1
            else:
                failed += 1
            results.append(
                {
                    "subscription_id": str(sub["id"]),
                    "user_agent": sub.get("user_agent"),
                    "status": next_status,
                    "http_status": status_code,
                    "detail": detail,
                }
            )

    email_fallback_status: str | None = None
    if sent == 0 and isinstance(pref_row, dict) and pref_row.get("push_email_fallback") and pref_row.get("email"):
        subject, plain_text, html_body = build_operator_alert_email(
            title="SpinSense Test Alert",
            branch_name="Account Diagnostics",
            detail="Email Alert Fallback is working. If Web Push cannot reach your devices, SpinSense will send alerts here.",
            severity="positive",
            target_url=None,
            recipient_name=pref_row.get("full_name"),
            logo_src=_resolve_email_logo_url(),
        )
        email_res = send_transactional_email(
            to_email=str(pref_row["email"]),
            subject=subject,
            plain_text=plain_text,
            html_body=html_body,
        )
        email_fallback_status = str(email_res.get("status") or "failed")

    return {
        "total": len(subs),
        "sent": sent,
        "failed": failed,
        "pruned": pruned,
        "results": results,
        "email_fallback_status": email_fallback_status,
    }
