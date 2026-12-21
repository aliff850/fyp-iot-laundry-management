"""Focused boundary checks. PostgreSQL/RLS integration needs an isolated database."""

from contextlib import contextmanager
from pathlib import Path
from unittest.mock import MagicMock
from uuid import UUID

import httpx
import psycopg
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import main
import onboarding

USER_ID = "11111111-1111-1111-1111-111111111111"
OTHER_ID = "22222222-2222-2222-2222-222222222222"
ORG_ID = UUID("33333333-3333-3333-3333-333333333333")
REQUEST_ID = UUID("44444444-4444-4444-4444-444444444444")


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "public-test")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "server-test")
    monkeypatch.setenv("DATABASE_URL", "postgresql://unused/unused")


def user(intent=None):
    return {
        "id": USER_ID, "email_confirmed_at": "2026-10-27T00:00:00Z",
        "user_metadata": {"full_name": "Example Person", "phone": "+60123456789",
                          "onboarding_intent": intent or {"kind": "owner", "organization_name": "Example Laundry"}},
        "app_metadata": {"provider": "email"},
    }


def fake_response(status, payload):
    return httpx.Response(status, json=payload, request=httpx.Request("GET", "https://example.supabase.co/auth/v1/user"))


def test_demo_auth_removed_and_health_lists_only_current_contracts():
    paths = {route.path for route in main.app.routes if hasattr(route, "path")}
    assert "/auth/token" not in paths and "/auth/register" not in paths
    contract = main.app.openapi()["paths"]
    assert "/onboarding" in contract and "/join-requests" in contract
    assert "/auth/token" not in main.api_status()["endpoints"]


def test_http_route_gate_and_missing_identity():
    client = TestClient(main.app)
    assert client.get("/api/status").status_code == 200
    assert client.get("/branches").status_code == 401
    assert client.post("/auth/token", json={"username": "admin", "password": "admin"}).status_code == 410
    assert client.get("/onboarding").status_code == 401


@pytest.mark.parametrize("token,status,payload,expected", [
    ("expired", 401, {"msg": "expired"}, 401),
    ("unconfirmed", 200, {**user(), "email_confirmed_at": None}, 403),
    ("confirmed", 200, user(), 200),
])
def test_auth_verification(monkeypatch, token, status, payload, expected):
    monkeypatch.setattr(onboarding.httpx, "get", lambda *a, **k: fake_response(status, payload))
    if expected == 200:
        assert onboarding._user(f"Bearer {token}")["id"] == USER_ID
    else:
        with pytest.raises(HTTPException) as exc:
            onboarding._user(f"Bearer {token}")
        assert exc.value.status_code == expected
    with pytest.raises(HTTPException) as exc:
        onboarding._user(None)
    assert exc.value.status_code == 401


def test_metadata_role_cannot_become_registration_authority():
    identity = user()
    identity["user_metadata"]["role"] = "owner"
    assert onboarding._intent(identity)[:2] == ("owner", "Example Laundry")
    identity["user_metadata"]["onboarding_intent"] = {"kind": "personnel", "organization_id": "foreign"}
    with pytest.raises(HTTPException) as exc:
        onboarding._intent(identity)
    assert exc.value.status_code == 422


def test_banned_identity_is_denied_even_with_a_confirmed_email():
    identity = user()
    identity["banned_until"] = "2099-01-01T00:00:00Z"
    with pytest.raises(HTTPException) as exc:
        onboarding._assert_confirmed_active(identity)
    assert exc.value.status_code == 403


def test_current_database_membership_denies_stale_owner_claim():
    connection = MagicMock()
    connection.execute.return_value.fetchone.return_value = None
    with pytest.raises(HTTPException) as exc:
        onboarding._owner_organization(connection, USER_ID)
    assert exc.value.status_code == 403
    assert "m.state='active'" in connection.execute.call_args.args[0]
    assert "m.active" in connection.execute.call_args.args[0]


def test_approval_metadata_failure_leaves_provisional_membership(monkeypatch):
    connection = MagicMock()
    connection.execute.return_value.fetchone.side_effect = [
        {"organization_id": ORG_ID},
        {"id": REQUEST_ID, "organization_id": ORG_ID, "user_id": UUID(OTHER_ID), "state": "pending"},
        None,
    ]
    @contextmanager
    def database(**_kwargs):
        yield connection
    monkeypatch.setattr(onboarding, "_database", database)
    monkeypatch.setattr(onboarding, "_admin_user", lambda *_: user())
    monkeypatch.setattr(onboarding, "_role_metadata", lambda *args: (_ for _ in ()).throw(HTTPException(503)))
    with pytest.raises(HTTPException) as exc:
        onboarding.decide(REQUEST_ID, onboarding.Decision(decision="approve", role="machine_maintenance"), user())
    assert exc.value.status_code == 503
    statements = [call.args[0] for call in connection.execute.call_args_list]
    assert any("state='approval_pending'" in sql for sql in statements)
    assert not any("state='approved_unassigned'" in sql for sql in statements)


def test_cross_organization_decision_is_not_found(monkeypatch):
    connection = MagicMock()
    connection.execute.return_value.fetchone.side_effect = [{"organization_id": ORG_ID}, None]
    @contextmanager
    def database(**_kwargs):
        yield connection
    monkeypatch.setattr(onboarding, "_database", database)
    with pytest.raises(HTTPException) as exc:
        onboarding.decide(REQUEST_ID, onboarding.Decision(decision="reject"), user())
    assert exc.value.status_code == 404
    assert connection.execute.call_args.args[1] == (REQUEST_ID, ORG_ID)


def test_owner_retry_after_metadata_failure_uses_one_organization(monkeypatch):
    first = MagicMock()
    first.execute.return_value.fetchone.side_effect = [None, {"id": ORG_ID}]
    retry = MagicMock()
    retry.execute.return_value.fetchone.side_effect = [
        {"organization_id": ORG_ID, "state": "provisioning", "role": "owner"},
        {"intent_kind": "owner", "intent_value": "Example Laundry"},
    ]
    finalize = MagicMock()
    status = MagicMock()
    status.execute.return_value.fetchone.return_value = {
        "organization_id": ORG_ID, "organization_name": "Example Laundry",
        "organization_state": "active", "state": "active", "role": "owner", "active": True,
    }
    connections = iter([first, retry, finalize, status])
    @contextmanager
    def database(**_kwargs):
        yield next(connections)
    monkeypatch.setattr(onboarding, "_database", database)
    attempts = iter([False, True])
    def sync(*_):
        if not next(attempts):
            raise HTTPException(503, "retry")
    monkeypatch.setattr(onboarding, "_role_metadata", sync)
    with pytest.raises(HTTPException):
        onboarding.complete_onboarding(user())
    result = onboarding.complete_onboarding(user())
    assert result["state"] == "active" and result["role"] == "owner"
    assert sum("insert into public.organizations" in call.args[0] for call in first.execute.call_args_list) == 1
    assert not any("insert into public.organizations" in call.args[0] for call in retry.execute.call_args_list)


def test_admin_key_is_never_sent_as_bearer(monkeypatch):
    def admin_put(*args, **kwargs):
        assert kwargs["headers"] == {"apikey": "server-test"}
        return fake_response(200, {"app_metadata": {"provider": "email", "role": "owner"}})
    monkeypatch.setattr(onboarding.httpx, "put", admin_put)
    onboarding._role_metadata(USER_ID, "owner", user())


def test_database_failure_reports_safe_category_without_connection_string(monkeypatch, caplog):
    secret = "do-not-log-this-password"
    monkeypatch.setattr(
        onboarding,
        "_configuration",
        lambda: ("https://test.supabase.co", "key", f"postgresql://user:{secret}@pooler.example/postgres"),
    )

    def unavailable(_dsn):
        raise psycopg.OperationalError(f"connection timed out for password {secret}")

    monkeypatch.setattr(onboarding, "_checkout_db_connection", unavailable)
    with caplog.at_level("ERROR", logger="onboarding"):
        with pytest.raises(HTTPException) as error:
            with onboarding._database(read_only=True):
                pass

    assert error.value.status_code == 503
    assert error.value.detail == "Onboarding database is unavailable"
    assert "phase=connect category=timeout" in caplog.text
    assert secret not in caplog.text


def test_update_own_profile_updates_profiles_without_changing_role_or_intent(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        {"state": "active", "active": True, "organization_state": "active"},
        {
            "organization_id": ORG_ID,
            "organization_name": "SpinCo",
            "organization_state": "active",
            "business_timezone": "Asia/Kuala_Lumpur",
            "state": "active",
            "role": "branch_manager",
            "active": True,
            "full_name": "Amina Updated",
            "phone": "+60129998888",
        },
    ]

    @contextmanager
    def database(**_kwargs):
        yield conn

    monkeypatch.setattr(onboarding, "_database", database)
    payload = onboarding.ProfileUpdate(full_name="  Amina Updated  ", phone="+60129998888")
    result = onboarding.update_own_profile(payload, user())

    assert result["profile"] == {"full_name": "Amina Updated", "phone": "+60129998888"}
    assert result["role"] == "branch_manager"
    assert result["organization"]["business_timezone"] == "Asia/Kuala_Lumpur"
    update_call = conn.execute.call_args_list[1]
    assert "update public.profiles set full_name = %s, phone = %s" in update_call.args[0]
    assert update_call.args[1] == ("Amina Updated", "+60129998888", USER_ID)

    # Inactive membership or closed organization is denied with 403
    conn.execute.return_value.fetchone.side_effect = [
        {"state": "deactivated", "active": False, "organization_state": "active"},
    ]
    with pytest.raises(HTTPException) as exc:
        onboarding.update_own_profile(payload, user())
    assert exc.value.status_code == 403

    with pytest.raises(ValueError):
        onboarding.ProfileUpdate(full_name=" ", phone="+60129998888")
    with pytest.raises(ValueError):
        onboarding.ProfileUpdate(full_name="Amina", phone="bad!")


def test_update_organization_owner_only_and_timezone_validated(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        {"organization_id": ORG_ID},  # _owner_organization
        {
            "id": ORG_ID,
            "name": "SpinCo Central",
            "business_timezone": "Asia/Singapore",
            "logo_url": "https://cdn.test/logo.png",
        },
    ]

    @contextmanager
    def database(**_kwargs):
        yield conn

    monkeypatch.setattr(onboarding, "_database", database)
    payload = onboarding.OrganizationUpdate(
        name="  SpinCo Central  ",
        business_timezone="Asia/Singapore",
    )
    res = onboarding.update_organization(payload, user())
    assert res["organization"] == {
        "id": str(ORG_ID),
        "name": "SpinCo Central",
        "business_timezone": "Asia/Singapore",
        "logo_url": "https://cdn.test/logo.png",
    }

    with pytest.raises(ValueError):
        onboarding.OrganizationUpdate(name="SpinCo", business_timezone="Mars/Phobos")
    with pytest.raises(ValueError):
        onboarding.OrganizationUpdate(name="   ", business_timezone="Asia/Kuala_Lumpur")


def test_is_email_registered_and_endpoint_validation_and_rate_limit(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        {"?column?": 1},
        None,
    ]

    assert onboarding.is_email_registered(conn, "  Owner@Example.COM ") is True
    assert onboarding.is_email_registered(conn, "new@example.com") is False
    assert conn.execute.call_args_list[0].args[1] == ("owner@example.com",)

    @contextmanager
    def database(**_kwargs):
        yield conn

    conn.execute.return_value.fetchone.side_effect = [{"?column?": 1}, None]
    monkeypatch.setattr(onboarding, "_database", database)
    onboarding._EMAIL_CHECK_ATTEMPTS.clear()

    client = TestClient(main.app)
    resp_existing = client.post(
        "/public/registration-email-check",
        json={"email": "Owner@Example.COM"},
    )
    assert resp_existing.status_code == 200
    assert resp_existing.json() == {"registered": True}

    resp_available = client.post(
        "/public/registration-email-check",
        json={"email": "fresh@example.com"},
    )
    assert resp_available.status_code == 200
    assert resp_available.json() == {"registered": False}

    resp_bad = client.post(
        "/public/registration-email-check",
        json={"email": "not-an-email"},
    )
    assert resp_bad.status_code == 422

    onboarding._EMAIL_CHECK_ATTEMPTS.clear()
    conn.execute.return_value.fetchone.side_effect = None
    conn.execute.return_value.fetchone.return_value = None
    for _ in range(onboarding._EMAIL_CHECK_MAX_ATTEMPTS):
        ok_resp = client.post(
            "/public/registration-email-check",
            json={"email": "fresh@example.com"},
            headers={"x-forwarded-for": "203.0.113.10"},
        )
        assert ok_resp.status_code == 200

    limited_resp = client.post(
        "/public/registration-email-check",
        json={"email": "fresh@example.com"},
        headers={"x-forwarded-for": "203.0.113.10"},
    )
    assert limited_resp.status_code == 429
    assert "Retry-After" in limited_resp.headers
    onboarding._EMAIL_CHECK_ATTEMPTS.clear()


def test_user_auth_singleflight_and_expired_jwt_rejection(monkeypatch):
    import base64
    import concurrent.futures
    import json as json_mod
    import threading

    def make_jwt(exp: int) -> str:
        header = base64.urlsafe_b64encode(b'{"alg":"ES256"}').decode().rstrip("=")
        payload = base64.urlsafe_b64encode(json_mod.dumps({"sub": USER_ID, "exp": exp}).encode()).decode().rstrip("=")
        return f"{header}.{payload}.sig"

    expired_jwt = make_jwt(1_000_000)
    monkeypatch.setattr(onboarding, "_http_get", lambda *a, **k: pytest.fail("expired JWT should reject before HTTP"))
    with pytest.raises(HTTPException) as exc:
        onboarding._user(f"Bearer {expired_jwt}")
    assert exc.value.status_code == 401

    valid_jwt = make_jwt(4_000_000_000)
    calls = {"count": 0}
    gate = threading.Event()

    def slow_http_get(*_args, **_kwargs):
        calls["count"] += 1
        gate.wait(timeout=1.0)
        return fake_response(200, user())

    with onboarding._TOKEN_CACHE_LOCK:
        onboarding._TOKEN_CACHE.clear()
    monkeypatch.setattr(onboarding, "_http_get", slow_http_get)

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(onboarding._user, f"Bearer {valid_jwt}") for _ in range(4)]
        gate.set()
        results = [f.result() for f in futures]

    assert all(r["id"] == USER_ID for r in results)
    assert calls["count"] == 1
    with onboarding._TOKEN_CACHE_LOCK:
        onboarding._TOKEN_CACHE.clear()


def test_public_organizations_includes_logo_url_without_private_fields(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": ORG_ID,
            "name": "SpinCo Central",
            "logo_url": "https://cdn.test/organization-logos/org-1/logo.png",
        },
        {
            "id": "22222222-2222-2222-2222-222222222222",
            "name": "FreshWash Hub",
            "logo_url": None,
        },
    ]

    @contextmanager
    def database(**_kwargs):
        yield conn

    monkeypatch.setattr(onboarding, "_database", database)
    client = TestClient(main.app)
    resp = client.get("/public/organizations")
    assert resp.status_code == 200
    assert resp.json() == {
        "organizations": [
            {
                "id": str(ORG_ID),
                "name": "SpinCo Central",
                "logo_url": "https://cdn.test/organization-logos/org-1/logo.png",
            },
            {
                "id": "22222222-2222-2222-2222-222222222222",
                "name": "FreshWash Hub",
                "logo_url": None,
            },
        ]
    }
    sql = conn.execute.call_args_list[0].args[0]
    assert "select id, name, logo_url from public.organizations" in sql


def test_reapply_join_request_same_or_different_org_preserves_history(monkeypatch):
    new_org_id = UUID("22222222-2222-2222-2222-222222222222")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        {
            "organization_id": ORG_ID,
            "state": "rejected",
            "role": None,
            "active": True,
            "intent_kind": "personnel",
        },
        None,  # no open pending/approval_pending request
        {"id": new_org_id},  # target org is active
    ]

    @contextmanager
    def database(**_kwargs):
        yield conn

    monkeypatch.setattr(onboarding, "_database", database)
    monkeypatch.setattr(
        onboarding,
        "_status",
        lambda _conn, _uid: {
            "state": "pending",
            "organization": {"id": str(new_org_id), "name": "FreshWash Hub", "logo_url": None, "business_timezone": "Asia/Kuala_Lumpur"},
            "role": None,
            "profile": {"full_name": "Ali Staff", "phone": "+60123456789"},
        },
    )

    res = onboarding.reapply_join_request(
        onboarding.JoinRequestReapply(organization_id=new_org_id),
        user={"id": USER_ID},
    )
    assert res["state"] == "pending"
    assert res["organization"]["id"] == str(new_org_id)
    sqls = [c.args[0].lower() for c in conn.execute.call_args_list]
    assert any("update public.memberships" in s and "state = 'pending'" in s for s in sqls)
    assert any("insert into public.join_requests" in s for s in sqls)
    assert not any("delete from public.join_requests" in s for s in sqls)
    assert not any("delete from public.join_request_decisions" in s for s in sqls)


def test_reapply_join_request_guards(monkeypatch):
    target_org_id = UUID("22222222-2222-2222-2222-222222222222")

    # Non-rejected (pending) returns 409
    conn_pending = MagicMock()
    conn_pending.execute.return_value.fetchone.side_effect = [
        {"organization_id": ORG_ID, "state": "pending", "role": None, "active": True, "intent_kind": "personnel"},
    ]

    @contextmanager
    def db_pending(**_kwargs):
        yield conn_pending

    monkeypatch.setattr(onboarding, "_database", db_pending)
    with pytest.raises(HTTPException) as exc:
        onboarding.reapply_join_request(onboarding.JoinRequestReapply(organization_id=target_org_id), user={"id": USER_ID})
    assert exc.value.status_code == 409

    # Owner / role already assigned returns 403
    conn_owner = MagicMock()
    conn_owner.execute.return_value.fetchone.side_effect = [
        {"organization_id": ORG_ID, "state": "active", "role": "owner", "active": True, "intent_kind": "owner"},
    ]

    @contextmanager
    def db_owner(**_kwargs):
        yield conn_owner

    monkeypatch.setattr(onboarding, "_database", db_owner)
    with pytest.raises(HTTPException) as exc:
        onboarding.reapply_join_request(onboarding.JoinRequestReapply(organization_id=target_org_id), user={"id": USER_ID})
    assert exc.value.status_code == 403

    # Inactive or missing target org returns 409
    conn_no_org = MagicMock()
    conn_no_org.execute.return_value.fetchone.side_effect = [
        {"organization_id": ORG_ID, "state": "rejected", "role": None, "active": True, "intent_kind": "personnel"},
        None,
        None,
    ]

    @contextmanager
    def db_no_org(**_kwargs):
        yield conn_no_org

    monkeypatch.setattr(onboarding, "_database", db_no_org)
    with pytest.raises(HTTPException) as exc:
        onboarding.reapply_join_request(onboarding.JoinRequestReapply(organization_id=target_org_id), user={"id": USER_ID})
    assert exc.value.status_code == 409
