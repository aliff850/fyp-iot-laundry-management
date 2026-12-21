"""Focused tests for Web Push subscription routes, transition alerts, and pruning/revocation."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from pywebpush import WebPushException

import branches
import edge
import main
import push_notifications


@pytest.fixture(autouse=True)
def _reset_push_cooldowns_and_sweeps():
    push_notifications._LPG_ALERT_LAST_SENT_MONOTONIC.clear()
    push_notifications._LAST_RETRY_SWEEP_MONOTONIC = 0.0
    push_notifications._LAST_MAINT_PUSH_SWEEP_MONOTONIC = 0.0
    yield
    push_notifications._LPG_ALERT_LAST_SENT_MONOTONIC.clear()

USER = UUID("11111111-1111-1111-1111-111111111111")
TARGET_USER = UUID("22222222-2222-2222-2222-222222222222")
ORG = UUID("33333333-3333-3333-3333-333333333333")
BRANCH_A = UUID("44444444-4444-4444-4444-444444444444")
DEV_M1 = UUID("66666666-6666-6666-6666-666666666666")
DEV_L1 = UUID("77777777-7777-7777-7777-777777777777")
SUB_1 = UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
ATTEMPT_1 = UUID("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")


def _member(role="owner", state="active"):
    return {
        "organization_id": ORG,
        "state": state,
        "role": role,
        "active": state == "active",
        "organization_state": "active",
    }


def _mock_db(conn):
    @contextmanager
    def db(**_kwargs):
        yield conn

    return db


def test_push_public_key_reflects_vapid_env(monkeypatch):
    conn = MagicMock()
    monkeypatch.setattr(push_notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(push_notifications, "_membership", lambda _c, _u: _member("owner"))
    monkeypatch.delenv("VAPID_PUBLIC_KEY", raising=False)
    monkeypatch.delenv("VAPID_PRIVATE_KEY", raising=False)

    main.app.dependency_overrides[push_notifications._user] = lambda: {"id": str(USER)}
    try:
        client = TestClient(main.app)
        unconfigured = client.get("/push/public-key")
        assert unconfigured.status_code == 200
        assert unconfigured.json() == {"configured": False, "public_key": None}

        monkeypatch.setenv("VAPID_PUBLIC_KEY", "BEl6testPublicKeyValue")
        monkeypatch.setenv("VAPID_PRIVATE_KEY", "testPrivateKeyValue")
        configured = client.get("/push/public-key")
        assert configured.status_code == 200
        assert configured.json() == {
            "configured": True,
            "public_key": "BEl6testPublicKeyValue",
        }
    finally:
        main.app.dependency_overrides.clear()


def test_push_subscription_requires_https_and_active_operator(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = {"id": SUB_1}
    monkeypatch.setattr(push_notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(push_notifications, "_membership", lambda _c, _u: _member("lpg_maintenance"))
    main.app.dependency_overrides[push_notifications._user] = lambda: {"id": str(USER)}

    try:
        client = TestClient(main.app)
        bad_scheme = client.post(
            "/push/subscriptions",
            json={
                "endpoint": "http://push.example.com/sub/123",
                "keys": {"p256dh": "p256dh_key_value", "auth": "auth_secret_value"},
            },
        )
        assert bad_scheme.status_code == 422

        saved = client.post(
            "/push/subscriptions",
            json={
                "endpoint": "https://push.example.com/sub/123",
                "keys": {"p256dh": "p256dh_key_value", "auth": "auth_secret_value"},
                "user_agent": "Chrome/130 Android",
            },
        )
        assert saved.status_code == 200
        assert saved.json() == {"saved": True, "subscription_id": str(SUB_1)}

        monkeypatch.setattr(
            push_notifications,
            "_membership",
            lambda _c, _u: _member("lpg_maintenance", state="pending_approval"),
        )
        denied = client.post(
            "/push/subscriptions",
            json={
                "endpoint": "https://push.example.com/sub/123",
                "keys": {"p256dh": "p256dh_key_value", "auth": "auth_secret_value"},
            },
        )
        assert denied.status_code == 403

        deleted = client.request(
            "DELETE",
            "/push/subscriptions",
            json={"endpoint": "https://push.example.com/sub/123"},
        )
        assert deleted.status_code == 200
        assert deleted.json() == {"revoked": True}
    finally:
        main.app.dependency_overrides.clear()


def test_machine_push_only_fires_on_fault_transition_not_routine_or_replay(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    sent_payloads: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "_send_web_push",
        lambda sub_info, payload_json, _priv, _claims: sent_payloads.append(
            {"sub": sub_info, "payload": json.loads(payload_json)}
        ),
    )

    device = {
        "id": DEV_M1,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "washer-01",
        "label": "Washer 01",
    }
    t0 = datetime(2026, 11, 16, 1, 0, tzinfo=timezone.utc)

    # Routine RUNNING transition should not emit Web Push
    conn_routine = MagicMock()
    conn_routine.execute.return_value.fetchone.return_value = {
        "last_machine_state": "IDLE",
        "last_fault_code": None,
        "last_sample_at": t0 - timedelta(minutes=1),
    }
    assert (
        push_notifications.evaluate_and_dispatch_machine_state(
            conn_routine,
            device=device,
            state_payload={"state": "RUNNING", "fault_code": None},
            sample_at=t0,
        )
        == 0
    )
    assert sent_payloads == []

    # Fault transition emits critical push with branch metadata and recipient query checks
    conn_fault = MagicMock()
    conn_fault.execute.return_value.fetchone.side_effect = [
        {
            "last_machine_state": "RUNNING",
            "last_fault_code": None,
            "last_sample_at": t0,
        },
        {"name": "MSU Shah Alam"},
        {"id": ATTEMPT_1},
    ]
    conn_fault.execute.return_value.fetchall.return_value = [
        {
            "id": SUB_1,
            "user_id": USER,
            "endpoint": "https://push.example.com/sub/1",
            "p256dh": "p256dh-val",
            "auth": "auth-val",
        }
    ]
    sent = push_notifications.evaluate_and_dispatch_machine_state(
        conn_fault,
        device=device,
        state_payload={"state": "ERROR", "fault_code": "E14"},
        sample_at=t0 + timedelta(seconds=10),
    )
    assert sent == 1
    assert len(sent_payloads) == 1
    payload = sent_payloads[0]["payload"]
    assert payload["branch_name"] == "MSU Shah Alam"
    assert payload["category"] == "machine"
    assert payload["kind"] == "machine_fault"
    assert "E14" in payload["body"]
    assert payload["url"] == f"/branches/{BRANCH_A}/machines"

    # Recipient SQL enforces machine_maintenance isolation (not lpg_maintenance)
    recipient_sql = next(
        call.args[0]
        for call in conn_fault.execute.call_args_list
        if "from public.push_subscriptions ps" in call.args[0]
    )
    assert "m.role = 'machine_maintenance'" in recipient_sql
    assert "m.role = 'lpg_maintenance'" in recipient_sql
    assert "ps.revoked_at is null" in recipient_sql

    # Replay older/equal sample is ignored before updating device_notification_states
    conn_replay = MagicMock()
    conn_replay.execute.return_value.fetchone.return_value = {
        "last_machine_state": "RUNNING",
        "last_fault_code": None,
        "last_sample_at": t0 + timedelta(seconds=10),
    }
    assert (
        push_notifications.evaluate_and_dispatch_machine_state(
            conn_replay,
            device=device,
            state_payload={"state": "ERROR", "fault_code": "E99"},
            sample_at=t0 + timedelta(seconds=5),
        )
        == 0
    )
    assert len(sent_payloads) == 1


def test_lpg_push_dispatches_fuel_and_gas_alerts_and_prunes_410(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    def fake_send(_sub_info, _payload_json, _priv, _claims):
        raise WebPushException("Gone", response=SimpleNamespace(status_code=410))

    monkeypatch.setattr(push_notifications, "_send_web_push", fake_send)

    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        {
            "last_lpg_band": "low",
            "last_gas_condition": "normal",
            "last_maintenance_mode": False,
            "last_sample_at": datetime(2026, 11, 16, 1, 0, tzinfo=timezone.utc),
        },
        {"name": "Subang Jaya"},
        {"id": ATTEMPT_1},
        {"id": ATTEMPT_1},
    ]
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": SUB_1,
            "user_id": USER,
            "endpoint": "https://push.example.com/sub/expired",
            "p256dh": "p256dh-val",
            "auth": "auth-val",
        }
    ]

    device = {
        "id": DEV_L1,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "tank-01",
        "label": "Tank 01",
        "status": "active",
    }
    sent = push_notifications.evaluate_and_dispatch_lpg_observation(
        conn,
        device=device,
        observation={
            "freshness": "fresh",
            "sample_at": "2026-11-16T01:05:00Z",
            "values": {"lpg_percent": 3.5},
            "quality": {"maintenance_mode": False},
        },
        gas_info={
            "ppm_calibrated": True,
            "gas_condition": "critical",
            "estimated_ppm": 950.0,
        },
    )
    assert sent == 0
    executed_sql = "\n".join(call.args[0] for call in conn.execute.call_args_list)
    assert "update public.push_subscriptions set revoked_at = now() where id = %s" in executed_sql
    assert "'pruned'" in executed_sql or "status = %s" in executed_sql


def test_branch_membership_revocation_clears_push_subscriptions(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        {"user_id": TARGET_USER, "role": "lpg_maintenance", "state": "active", "active": True},
        {"name": "MSU Shah Alam", "primary_manager_user_id": None},
        {"user_id": TARGET_USER, "role": "lpg_maintenance", "state": "active", "active": True},
        {"cnt": 0},
    ]
    monkeypatch.setattr(branches, "_database", _mock_db(conn))
    monkeypatch.setattr(branches, "_membership", lambda _c, _u: _member("owner"))
    monkeypatch.setattr(branches, "_admin_user", lambda _uid: SimpleNamespace(id=str(TARGET_USER)))
    monkeypatch.setattr(branches, "_assert_confirmed_active", lambda _u: None)
    monkeypatch.setattr(branches, "_role_metadata", lambda *_a, **_kw: None)

    revoked_calls: list[tuple] = []
    monkeypatch.setattr(
        push_notifications,
        "revoke_user_push_subscriptions",
        lambda _conn, uid, org: revoked_calls.append((uid, org)),
    )

    main.app.dependency_overrides[branches._user] = lambda: {"id": str(USER)}
    try:
        client = TestClient(main.app)
        role_res = client.patch(
            f"/personnel/{TARGET_USER}/role",
            json={"role": None},
        )
        assert role_res.status_code == 200

        remove_res = client.delete(f"/branches/{BRANCH_A}/personnel/{TARGET_USER}")
        assert remove_res.status_code == 200
        assert revoked_calls == [(TARGET_USER, ORG), (TARGET_USER, ORG)]
    finally:
        main.app.dependency_overrides.clear()


def test_edge_sync_batch_evaluates_only_newest_lpg_sample_per_device(monkeypatch):
    gw_id = UUID("99999999-9999-9999-9999-999999999999")
    device_row = {
        "id": DEV_L1,
        "source_id": "tank-01",
        "source_kind": "physical",
        "device_type": "lpg_edge_node",
        "label": "Tank 01",
        "status": "active",
    }
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = [device_row]
    conn.execute.return_value.fetchone.return_value = {"id": UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")}
    monkeypatch.setattr(edge, "_database", _mock_db(conn))

    import lpg_operations

    monkeypatch.setattr(
        lpg_operations,
        "_project_safety_observation",
        lambda obs_row, _now: {
            "freshness": "fresh",
            "sample_at": obs_row["source_recorded_at"].isoformat().replace("+00:00", "Z"),
            "values": {"lpg_percent": 12.0},
            "quality": {"maintenance_mode": False},
        },
    )
    monkeypatch.setattr(
        lpg_operations,
        "_gas_interpretation_from_observation",
        lambda _obs: {"gas_condition": "normal", "ppm_calibrated": True},
    )

    seen_samples: list[str] = []
    monkeypatch.setattr(
        push_notifications,
        "evaluate_and_dispatch_lpg_observation",
        lambda _conn, *, device, observation, gas_info: seen_samples.append(observation["sample_at"]) or 0,
    )

    main.app.dependency_overrides[edge._gateway] = lambda: {
        "id": gw_id,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "status": "active",
        "config_revision": 1,
    }
    try:
        client = TestClient(main.app)
        res = client.post(
            "/edge/sync",
            json={
                "gateway_id": str(gw_id),
                "batch_id": "aaaaaaaa-1111-1111-1111-111111111111",
                "records": [
                    {
                        "record_id": "bbbbbbbb-1111-1111-1111-111111111111",
                        "edge_id": 1,
                        "source_id": "tank-01",
                        "gateway_receipt_at": "2026-11-16T01:02:05Z",
                        "source_recorded_at": "2026-11-16T01:02:00Z",
                        "payload": {"lpg_percent": 14.0},
                    },
                    {
                        "record_id": "bbbbbbbb-2222-2222-2222-222222222222",
                        "edge_id": 2,
                        "source_id": "tank-01",
                        "gateway_receipt_at": "2026-11-16T01:09:05Z",
                        "source_recorded_at": "2026-11-16T01:09:00Z",
                        "payload": {"lpg_percent": 12.0},
                    },
                    {
                        "record_id": "bbbbbbbb-3333-3333-3333-333333333333",
                        "edge_id": 3,
                        "source_id": "tank-01",
                        "gateway_receipt_at": "2026-11-16T01:01:05Z",
                        "source_recorded_at": "2026-11-16T01:01:00Z",
                        "payload": {"lpg_percent": 15.0},
                    },
                ],
            },
        )
        assert res.status_code == 200
        assert seen_samples == ["2026-11-16T01:09:00Z"]
    finally:
        main.app.dependency_overrides.clear()


def test_stale_lpg_critical_still_dispatches_push(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = None
    dispatched: list[dict] = []

    monkeypatch.setattr(
        push_notifications,
        "_dispatch_alerts_for_device",
        lambda _c, **kwargs: dispatched.extend(kwargs["alerts"]) or len(kwargs["alerts"]),
    )
    device = {
        "id": DEV_L1,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "lpg-node-01",
        "label": "LPG Node 01",
        "status": "active",
    }
    sent = push_notifications.evaluate_and_dispatch_lpg_observation(
        conn,
        device=device,
        observation={
            "freshness": "stale",
            "sample_at": "2026-12-02T17:00:45Z",
            "values": {"lpg_percent": 0.0},
            "quality": {"maintenance_mode": False},
        },
        gas_info={"ppm_calibrated": False, "gas_condition": None, "estimated_ppm": None},
    )
    assert sent == 1
    assert [a["kind"] for a in dispatched] == ["lpg_critical"]


def test_send_web_push_uses_high_urgency_ttl_and_copies_claims(monkeypatch):
    captured: dict = {}

    def fake_webpush(**kwargs):
        kwargs["vapid_claims"]["aud"] = "https://fcm.googleapis.com"
        captured.update(kwargs)

    monkeypatch.setattr(push_notifications, "webpush", fake_webpush)
    original_claims = {"sub": "mailto:ops@example.com"}

    push_notifications._send_web_push(
        {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": {"p256dh": "k1", "auth": "a1"}},
        '{"title":"Alert"}',
        "priv-key",
        original_claims,
    )

    assert captured["ttl"] == 900
    assert captured["headers"] == {"Urgency": "high"}
    assert "aud" not in original_claims


def test_machine_maintenance_enter_and_return_online_alerts_across_generic_devices(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    sent_payloads: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "_send_web_push",
        lambda sub_info, payload_json, _priv, _claims: sent_payloads.append(json.loads(payload_json)),
    )

    dryer = {
        "id": UUID("88888888-1111-1111-1111-111111111111"),
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "dryer-bay-04",
        "label": "Dryer Bay 04",
    }
    sub_row = [
        {
            "id": SUB_1,
            "user_id": USER,
            "endpoint": "https://push.example.com/sub/1",
            "p256dh": "p256dh-val",
            "auth": "auth-val",
        }
    ]
    t0 = datetime(2026, 12, 4, 2, 0, tzinfo=timezone.utc)

    # Routine RUNNING -> IDLE must NOT trigger machine_online
    conn_cycle = MagicMock()
    conn_cycle.execute.return_value.fetchone.return_value = {
        "last_machine_state": "RUNNING",
        "last_fault_code": None,
        "last_sample_at": t0,
    }
    assert (
        push_notifications.evaluate_and_dispatch_machine_state(
            conn_cycle,
            device=dryer,
            state_payload={"state": "IDLE", "fault_code": None},
            sample_at=t0 + timedelta(seconds=10),
        )
        == 0
    )
    assert sent_payloads == []

    # IDLE -> MAINTENANCE emits machine_maintenance
    conn_enter = MagicMock()
    conn_enter.execute.return_value.fetchall.side_effect = [sub_row, []]
    conn_enter.execute.return_value.fetchone.side_effect = [
        {"last_machine_state": "IDLE", "last_fault_code": None, "last_sample_at": t0 + timedelta(seconds=10)},
        {"name": "Subang Jaya"},
        {"id": ATTEMPT_1},
    ]
    assert (
        push_notifications.evaluate_and_dispatch_machine_state(
            conn_enter,
            device=dryer,
            state_payload={"state": "MAINTENANCE", "fault_code": "E02"},
            sample_at=t0 + timedelta(seconds=20),
        )
        == 1
    )
    assert sent_payloads[-1]["kind"] == "machine_maintenance"
    assert sent_payloads[-1]["severity"] == "warning"
    assert "Dryer Bay 04" in sent_payloads[-1]["body"]
    assert "E02" in sent_payloads[-1]["body"]

    # Repeat MAINTENANCE heartbeat does not emit again
    conn_repeat = MagicMock()
    conn_repeat.execute.return_value.fetchone.return_value = {
        "last_machine_state": "MAINTENANCE",
        "last_fault_code": "E02",
        "last_sample_at": t0 + timedelta(seconds=20),
    }
    assert (
        push_notifications.evaluate_and_dispatch_machine_state(
            conn_repeat,
            device=dryer,
            state_payload={"state": "MAINTENANCE", "fault_code": "E02"},
            sample_at=t0 + timedelta(seconds=35),
        )
        == 0
    )
    assert len(sent_payloads) == 1

    # MAINTENANCE -> IDLE emits machine_online
    conn_exit = MagicMock()
    conn_exit.execute.return_value.fetchall.side_effect = [sub_row, []]
    conn_exit.execute.return_value.fetchone.side_effect = [
        {"last_machine_state": "MAINTENANCE", "last_fault_code": "E02", "last_sample_at": t0 + timedelta(seconds=35)},
        {"name": "Subang Jaya"},
        {"id": UUID("cccccccc-1111-1111-1111-111111111111")},
    ]
    assert (
        push_notifications.evaluate_and_dispatch_machine_state(
            conn_exit,
            device=dryer,
            state_payload={"state": "IDLE", "fault_code": None},
            sample_at=t0 + timedelta(seconds=50),
        )
        == 1
    )
    assert sent_payloads[-1]["kind"] == "machine_online"
    assert sent_payloads[-1]["severity"] == "positive"
    assert "Dryer Bay 04" in sent_payloads[-1]["body"]


def test_lpg_maintenance_enter_and_return_online_independent_of_telemetry(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    sent_payloads: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "_send_web_push",
        lambda sub_info, payload_json, _priv, _claims: sent_payloads.append(json.loads(payload_json)),
    )

    node_b = {
        "id": UUID("99999999-2222-2222-2222-222222222222"),
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "lpg-bank-02",
        "label": "LPG Bank 02",
    }
    sub_row = [
        {
            "id": SUB_1,
            "user_id": USER,
            "endpoint": "https://push.example.com/sub/lpg",
            "p256dh": "p256dh-val",
            "auth": "auth-val",
        }
    ]
    t0 = datetime(2026, 12, 4, 3, 0, tzinfo=timezone.utc)

    # Enter maintenance from command/kiosk while telemetry is offline
    conn_start = MagicMock()
    conn_start.execute.return_value.fetchall.side_effect = [sub_row, []]
    conn_start.execute.return_value.fetchone.side_effect = [
        {"last_maintenance_mode": False},
        {"name": "Subang Jaya"},
        {"id": ATTEMPT_1},
    ]
    assert (
        push_notifications.evaluate_and_dispatch_lpg_maintenance_state(
            conn_start,
            device=node_b,
            is_maint=True,
            occurred_at=t0,
            session_kind="tank_swap",
            started_by="Ali",
        )
        == 1
    )
    assert sent_payloads[-1]["kind"] == "lpg_maintenance"
    assert "LPG Bank 02" in sent_payloads[-1]["body"]
    assert "tank swap" in sent_payloads[-1]["body"]

    # Exit maintenance resets baseline and emits lpg_online
    conn_end = MagicMock()
    conn_end.execute.return_value.fetchall.side_effect = [sub_row, []]
    conn_end.execute.return_value.fetchone.side_effect = [
        {"last_maintenance_mode": True},
        {"name": "Subang Jaya"},
        {"id": UUID("dddddddd-2222-2222-2222-222222222222")},
    ]
    assert (
        push_notifications.evaluate_and_dispatch_lpg_maintenance_state(
            conn_end,
            device=node_b,
            is_maint=False,
            occurred_at=t0 + timedelta(minutes=3),
        )
        == 1
    )
    assert sent_payloads[-1]["kind"] == "lpg_online"
    assert sent_payloads[-1]["severity"] == "positive"
    assert "LPG Bank 02" in sent_payloads[-1]["body"]


def test_pending_push_retry_backoff_and_post_revocation_guard(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    calls: list[str] = []

    def flaky_send(sub_info, _payload_json, _priv, _claims):
        calls.append(sub_info["endpoint"])
        if "transient" in sub_info["endpoint"]:
            raise WebPushException("Service Unavailable", response=SimpleNamespace(status_code=503))

    monkeypatch.setattr(push_notifications, "_send_web_push", flaky_send)

    read_conn = MagicMock()
    read_conn.execute.return_value.fetchall.return_value = [
        {
            "id": ATTEMPT_1,
            "subscription_id": SUB_1,
            "dedup_key": "machine_maintenance:dev1:t1",
            "payload_json": {"title": "Maintenance | MSU", "body": "Entered maintenance", "severity": "warning", "url": "/branches"},
            "retry_count": 0,
            "user_id": USER,
            "organization_id": ORG,
            "endpoint": "https://push.example.com/transient/1",
            "p256dh": "k1",
            "auth": "a1",
            "revoked_at": None,
            "member_active": True,
            "member_state": "active",
            "push_email_fallback": False,
            "full_name": "Ops",
            "email": "ops@example.com",
        },
        {
            "id": UUID("eeeeeeee-1111-1111-1111-111111111111"),
            "subscription_id": UUID("ffffffff-1111-1111-1111-111111111111"),
            "dedup_key": "machine_maintenance:dev1:t1",
            "payload_json": {"title": "Maintenance | MSU", "body": "Entered maintenance", "severity": "warning", "url": "/branches"},
            "retry_count": 1,
            "user_id": TARGET_USER,
            "organization_id": ORG,
            "endpoint": "https://push.example.com/revoked/2",
            "p256dh": "k2",
            "auth": "a2",
            "revoked_at": datetime.now(timezone.utc),
            "member_active": True,
            "member_state": "active",
            "push_email_fallback": False,
            "full_name": "ExStaff",
            "email": "ex@example.com",
        },
    ]
    write_conn = MagicMock()
    conns = [read_conn, write_conn, write_conn]

    @contextmanager
    def db_seq(**_kwargs):
        yield conns.pop(0)

    monkeypatch.setattr(push_notifications, "_database", db_seq)

    sent = push_notifications.deliver_pending_push_attempts(attempt_ids=[ATTEMPT_1], limit=10)
    assert sent == 0
    # Revoked member never triggers _send_web_push
    assert calls == ["https://push.example.com/transient/1"]
    executed_sql = "\n".join(c.args[0] for c in write_conn.execute.call_args_list)
    assert "set status = 'pending'" in executed_sql
    assert "set status = 'pruned'" in executed_sql


def test_email_fallback_for_zero_subscriptions_and_preferences_routes(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    emailed: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "send_transactional_email",
        lambda **kwargs: emailed.append(kwargs) or {"attempted": True, "channel": "email", "status": "sent", "detail": "ok"},
    )

    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [],  # zero push subscriptions
        [{"user_id": USER, "full_name": "Owner", "email": "owner@spinsense.test"}],
    ]
    conn.execute.return_value.fetchone.side_effect = [
        {"last_machine_state": "IDLE", "last_fault_code": None, "last_sample_at": datetime(2026, 12, 4, 1, 0, tzinfo=timezone.utc)},
        {"name": "MSU Shah Alam"},
        {"id": ATTEMPT_1},  # email_alert_attempts insert
    ]
    device = {
        "id": DEV_M1,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "washer-02",
        "label": "Washer 02",
    }
    sent = push_notifications.evaluate_and_dispatch_machine_state(
        conn,
        device=device,
        state_payload={"state": "MAINTENANCE", "fault_code": None},
        sample_at=datetime(2026, 12, 4, 1, 5, tzinfo=timezone.utc),
    )
    assert sent == 0
    assert len(emailed) == 1
    assert emailed[0]["to_email"] == "owner@spinsense.test"
    assert "Machine under maintenance" in emailed[0]["subject"]
    assert "Washer 02" in emailed[0]["plain_text"]

    # Route tests for /push/preferences and /push/test
    route_conn = MagicMock()
    route_conn.execute.return_value.fetchone.side_effect = [
        {"push_email_fallback": True},  # PATCH /push/preferences
        {"push_email_fallback": True, "full_name": "Owner", "email": "owner@spinsense.test"},  # POST /push/test pref_row
    ]
    route_conn.execute.return_value.fetchall.return_value = [
        {"id": SUB_1, "endpoint": "https://push.example.com/sub/1", "p256dh": "k", "auth": "a", "user_agent": "Chrome"}
    ]
    monkeypatch.setattr(push_notifications, "_database", _mock_db(route_conn))
    monkeypatch.setattr(push_notifications, "_membership", lambda _c, _u: _member("owner"))
    monkeypatch.setattr(push_notifications, "_send_web_push", lambda *_a: None)
    main.app.dependency_overrides[push_notifications._user] = lambda: {"id": str(USER)}
    try:
        client = TestClient(main.app)
        pref_res = client.patch("/push/preferences", json={"email_fallback_enabled": True})
        assert pref_res.status_code == 200
        pref_body = pref_res.json()
        assert pref_body["email_fallback_enabled"] is True
        assert pref_body["role"] == "owner"
        assert pref_body["alert_preferences"]["machine_cycle_complete"] is True
        assert pref_body["alert_preferences"]["customer_reports"] is True

        test_res = client.post("/push/test")
        assert test_res.status_code == 200
        assert test_res.json()["sent"] == 1
        assert test_res.json()["failed"] == 0
    finally:
        main.app.dependency_overrides.clear()


def test_customer_report_push_routes_to_customer_reports_without_pii(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    sent_payloads: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "_send_web_push",
        lambda _sub, payload_json, *_args: sent_payloads.append(json.loads(payload_json)),
    )

    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [
            {
                "id": SUB_1,
                "user_id": USER,
                "endpoint": "https://push.example.com/sub/owner",
                "p256dh": "k1",
                "auth": "a1",
                "push_alert_preferences": {"customer_reports": True},
            }
        ],
        [],
    ]
    conn.execute.return_value.fetchone.side_effect = [
        {"name": "MSU Shah Alam"},
        {"id": ATTEMPT_1},
    ]

    report_id = UUID("12121212-1212-1212-1212-121212121212")
    sent = push_notifications.evaluate_and_dispatch_customer_report(
        conn,
        organization_id=ORG,
        branch_id=BRANCH_A,
        report={
            "id": report_id,
            "reference_code": "RPT-ABCDEF12",
            "source_id": "washer-01",
            "asset_name": "Single washer 1",
            "category": "machine_stopped",
            "created_at": datetime(2026, 12, 11, 2, 0, tzinfo=timezone.utc),
        },
    )
    assert sent == 1
    assert len(sent_payloads) == 1
    payload = sent_payloads[0]
    assert payload["kind"] == "customer_report"
    assert payload["category"] == "machine"
    assert payload["url"] == f"/branches/{BRANCH_A}/customer-reports"
    assert payload["report_id"] == str(report_id)
    assert "Single washer 1" in payload["body"]
    assert "RPT-ABCDEF12" in payload["body"]

    # Confirm recipient SQL restricts lpg_maintenance to category='lpg'
    recipient_sql = conn.execute.call_args_list[0].args[0]
    assert "(%s = 'machine' and m.role = 'machine_maintenance'" in recipient_sql


def test_machine_cycle_push_formats_test_run_and_skips_stale_catchup(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    sent_payloads: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "_send_web_push",
        lambda _sub, payload_json, *_args: sent_payloads.append(json.loads(payload_json)),
    )

    device = {
        "id": DEV_M1,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "washer-01",
        "label": "Single washer 1",
    }
    now_utc = datetime.now(timezone.utc)

    fresh_cycle = SimpleNamespace(
        outcome="completed",
        program_id="Standard",
        running_seconds=180,
        finished_at=now_utc - timedelta(seconds=5),
    )
    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [
            {
                "id": SUB_1,
                "user_id": USER,
                "endpoint": "https://push.example.com/sub/1",
                "p256dh": "k",
                "auth": "a",
                "push_alert_preferences": {},
            }
        ],
        [],
    ]
    conn.execute.return_value.fetchone.side_effect = [
        {"name": "MSU Shah Alam"},
        {"id": ATTEMPT_1},
    ]
    sent = push_notifications.evaluate_and_dispatch_machine_cycle(
        conn,
        device=device,
        cycle=fresh_cycle,
        is_test_run=True,
    )
    assert sent == 1
    assert sent_payloads[0]["kind"] == "machine_completed"
    assert sent_payloads[0]["title"] == "Test run completed | MSU Shah Alam"
    assert "Test run with Single washer 1 finished Standard (180 s)" in sent_payloads[0]["body"]

    # Stale historical cycle (>10m old) does not flood Web Push after outage
    stale_cycle = SimpleNamespace(
        outcome="completed",
        program_id="Standard",
        running_seconds=180,
        finished_at=now_utc - timedelta(minutes=25),
    )
    assert (
        push_notifications.evaluate_and_dispatch_machine_cycle(
            MagicMock(),
            device=device,
            cycle=stale_cycle,
            is_test_run=False,
        )
        == 0
    )


def test_granular_push_category_opt_out_suppresses_push_and_fallback_only(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    sent_payloads: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "_send_web_push",
        lambda _sub, payload_json, *_args: sent_payloads.append(json.loads(payload_json)),
    )

    route_conn = MagicMock()
    route_conn.execute.return_value.fetchone.side_effect = [
        {
            "push_email_fallback": False,
            "push_alert_preferences": {"machine_cycle_complete": False},
            "email": "tech@spinsense.test",
        },
        {
            "push_email_fallback": False,
            "push_alert_preferences": {"machine_cycle_complete": False},
        },
    ]
    monkeypatch.setattr(push_notifications, "_database", _mock_db(route_conn))
    monkeypatch.setattr(push_notifications, "_membership", lambda _c, _u: _member("machine_maintenance"))
    main.app.dependency_overrides[push_notifications._user] = lambda: {"id": str(USER)}
    try:
        client = TestClient(main.app)
        get_res = client.get("/push/preferences")
        assert get_res.status_code == 200
        get_data = get_res.json()
        assert get_data["role"] == "machine_maintenance"
        assert get_data["alert_preferences"]["machine_cycle_complete"] is False
        assert get_data["alert_preferences"]["machine_fault"] is True
        assert "lpg_gas_leak" not in get_data["alert_preferences"]

        patch_res = client.patch(
            "/push/preferences",
            json={"alert_preferences": {"machine_cycle_complete": False}},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["alert_preferences"]["machine_cycle_complete"] is False
    finally:
        main.app.dependency_overrides.clear()

    # Dispatching machine_completed is skipped for opted-out user while fault stays enabled
    disp_conn = MagicMock()
    disp_conn.execute.return_value.fetchall.side_effect = [
        [
            {
                "id": SUB_1,
                "user_id": USER,
                "endpoint": "https://push.example.com/sub/1",
                "p256dh": "k",
                "auth": "a",
                "push_alert_preferences": {"machine_cycle_complete": False},
            }
        ],
        [],
    ]
    disp_conn.execute.return_value.fetchone.side_effect = [{"name": "MSU Shah Alam"}]
    cycle = SimpleNamespace(
        outcome="completed",
        program_id="Quick",
        running_seconds=60,
        finished_at=datetime.now(timezone.utc),
    )
    device = {
        "id": DEV_M1,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "washer-01",
        "label": "Washer 01",
    }
    sent = push_notifications.evaluate_and_dispatch_machine_cycle(
        disp_conn,
        device=device,
        cycle=cycle,
        is_test_run=False,
    )
    assert sent == 0
    assert sent_payloads == []


def test_due_maintenance_schedules_push_dispatches_daily_deduped(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    from zoneinfo import ZoneInfo

    today_iso = datetime.now(ZoneInfo("Asia/Kuala_Lumpur")).date().isoformat()
    sent_payloads: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "_send_web_push",
        lambda _sub, payload_json, *_args: sent_payloads.append(json.loads(payload_json)),
    )
    monkeypatch.setattr(push_notifications, "persist_rolled_schedules", lambda *_args: None)

    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [
            {
                "id": BRANCH_A,
                "organization_id": ORG,
                "name": "MSU Shah Alam",
                "maintenance_schedules": [
                    {
                        "id": "sched-1",
                        "start_date": today_iso,
                        "next_due_date": today_iso,
                        "interval_days": 7,
                        "machine_source_ids": ["washer-01"],
                    }
                ],
            }
        ],
        [{"source_id": "washer-01", "label": "Single washer 1"}],
        [
            {
                "id": SUB_1,
                "user_id": USER,
                "endpoint": "https://push.example.com/sub/1",
                "p256dh": "k",
                "auth": "a",
                "push_alert_preferences": {"maintenance_schedule": True},
            }
        ],
        [],
    ]
    conn.execute.return_value.fetchone.side_effect = [
        {"name": "MSU Shah Alam"},
        {"id": ATTEMPT_1},
    ]
    monkeypatch.setattr(push_notifications, "_database", _mock_db(conn))

    sent = push_notifications.evaluate_due_maintenance_schedules_push(force=True)
    assert sent == 1
    assert sent_payloads[0]["kind"] == "machine_maintenance_due"
    assert "Single washer 1" in sent_payloads[0]["body"]


def test_lpg_push_uses_configured_weight_and_ppm_thresholds(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    sent_payloads: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "_send_web_push",
        lambda _sub, payload_json, *_args: sent_payloads.append(json.loads(payload_json)),
    )

    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        None,
        {"name": "Subang Jaya"},
        {"id": ATTEMPT_1},
        {"id": ATTEMPT_1},
    ]
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": SUB_1,
            "user_id": USER,
            "endpoint": "https://push.example.com/sub/1",
            "p256dh": "p256dh-val",
            "auth": "auth-val",
        }
    ]
    device = {
        "id": DEV_L1,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "tank-01",
        "label": "Tank 01",
        "status": "active",
        "lpg_config": {
            "gas_warn_ppm": 50.0,
            "gas_crit_ppm": 150.0,
            "low_lpg_warn_kg": 4.0,
            "low_lpg_crit_kg": 1.2,
        },
    }
    sent = push_notifications.evaluate_and_dispatch_lpg_observation(
        conn,
        device=device,
        observation={
            "freshness": "fresh",
            "sample_at": "2026-11-16T01:05:00Z",
            "values": {"lpg_percent": 25.0, "lpg_weight_kg": 3.4, "estimated_ppm": 65.0},
            "quality": {
                "maintenance_mode": False,
                "ppm_calibrated": True,
                "gas_condition": "normal",
            },
        },
        gas_info={
            "ppm_calibrated": True,
            "gas_condition": "normal",
            "estimated_ppm": 65.0,
        },
    )
    assert sent == 2
    kinds = {p["kind"] for p in sent_payloads}
    assert kinds == {"lpg_low", "lpg_gas_warning"}
    low_payload = next(p for p in sent_payloads if p["kind"] == "lpg_low")
    assert "3.40 kg remaining" in low_payload["body"]


def test_lpg_scale_fault_push_triggers_and_routes_to_lpg_workspace(monkeypatch):
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub-key")
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv-key")

    sent_payloads: list[dict] = []
    monkeypatch.setattr(
        push_notifications,
        "_send_web_push",
        lambda _sub, payload_json, *_args: sent_payloads.append(json.loads(payload_json)),
    )

    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        None,
        {"name": "Subang Jaya"},
        {"id": ATTEMPT_1},
    ]
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": SUB_1,
            "user_id": USER,
            "endpoint": "https://push.example.com/sub/1",
            "p256dh": "p256dh-val",
            "auth": "auth-val",
            "push_alert_preferences": {"lpg_scale_fault": True},
        }
    ]
    device = {
        "id": DEV_L1,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "tank-01",
        "label": "Tank 01",
        "status": "active",
    }
    sent = push_notifications.evaluate_and_dispatch_lpg_observation(
        conn,
        device=device,
        observation={
            "freshness": "fresh",
            "sample_at": "2026-12-13T09:10:00Z",
            "values": {"lpg_percent": None, "lpg_weight_kg": None, "estimated_ppm": 12.0},
            "quality": {
                "maintenance_mode": False,
                "weight_valid": False,
                "scale_fault": True,
                "scale_fault_reason": "negative_weight",
                "ppm_calibrated": True,
                "gas_condition": "normal",
            },
        },
        gas_info={"ppm_calibrated": True, "gas_condition": "normal", "estimated_ppm": 12.0},
    )
    assert sent == 1
    assert len(sent_payloads) == 1
    assert sent_payloads[0]["kind"] == "lpg_scale_fault"
    assert sent_payloads[0]["severity"] == "warning"
    assert sent_payloads[0]["url"] == f"/branches/{BRANCH_A}/lpg"
    assert "negative scale reading" in sent_payloads[0]["body"]


def test_dispatch_post_commit_async_throttles_schedule_and_retry_sweeps(monkeypatch):
    monkeypatch.setattr(
        push_notifications,
        "_vapid_config",
        lambda: {"public_key": "pub", "private_key": "priv", "subject": "mailto:test@example.com"},
    )
    spawned: list[object] = []

    class FakeThread:
        def __init__(self, target, daemon=True, name=None):
            self.target = target
            self.name = name

        def start(self):
            spawned.append(self.name)

    monkeypatch.setattr(push_notifications.threading, "Thread", FakeThread)

    push_notifications._LAST_RETRY_SWEEP_MONOTONIC = 0.0
    push_notifications._LAST_MAINT_PUSH_SWEEP_MONOTONIC = 0.0

    # First idle call spawns one sweep thread
    push_notifications.dispatch_post_commit_async(include_schedule_sweep=True)
    assert len(spawned) == 1

    # Immediate repeat inside 60s/900s windows must NOT spawn a thread
    push_notifications._LAST_MAINT_PUSH_SWEEP_MONOTONIC = push_notifications.time.monotonic()
    push_notifications.dispatch_post_commit_async(include_schedule_sweep=True)
    assert len(spawned) == 1


def test_lpg_noise_alert_cooldown_and_unchanged_state_write_skip(monkeypatch):
    conn = MagicMock()
    now_dt = datetime(2026, 12, 20, 17, 0, 10, tzinfo=timezone.utc)
    conn.execute.return_value.fetchone.side_effect = [
        None,
        {
            "last_lpg_band": "normal",
            "last_gas_condition": "normal",
            "last_maintenance_mode": False,
            "last_scale_fault": False,
            "last_sample_at": now_dt - timedelta(seconds=10),
        },
        {
            "last_lpg_band": "low",
            "last_gas_condition": "normal",
            "last_maintenance_mode": False,
            "last_scale_fault": False,
            "last_sample_at": now_dt + timedelta(seconds=10),
        },
    ]
    dispatched: list[str] = []
    monkeypatch.setattr(
        push_notifications,
        "_dispatch_alerts_for_device",
        lambda _c, **kwargs: dispatched.extend(a["kind"] for a in kwargs["alerts"]) or len(kwargs["alerts"]),
    )
    device = {
        "id": DEV_L1,
        "organization_id": ORG,
        "branch_id": BRANCH_A,
        "source_id": "lpg-node-01",
        "label": "LPG Node 01",
        "status": "active",
    }

    # First low alert fires
    sent1 = push_notifications.evaluate_and_dispatch_lpg_observation(
        conn,
        device=device,
        observation={"freshness": "fresh", "sample_at": now_dt.isoformat(), "values": {"lpg_percent": 12.0}, "quality": {}},
        gas_info={"ppm_calibrated": True, "gas_condition": "normal", "estimated_ppm": 1.0},
    )
    assert sent1 == 1
    assert dispatched == ["lpg_low"]

    # Unchanged normal sample within 300s skips DB state write
    writes_before = sum(1 for c in conn.execute.call_args_list if "insert into public.device_notification_states" in c.args[0])
    sent2 = push_notifications.evaluate_and_dispatch_lpg_observation(
        conn,
        device=device,
        observation={"freshness": "fresh", "sample_at": (now_dt + timedelta(seconds=5)).isoformat(), "values": {"lpg_percent": 50.0}, "quality": {}},
        gas_info={"ppm_calibrated": True, "gas_condition": "normal", "estimated_ppm": 1.0},
    )
    writes_after = sum(1 for c in conn.execute.call_args_list if "insert into public.device_notification_states" in c.args[0])
    assert sent2 == 0
    assert writes_after == writes_before

    # Flapping back to low within 300s cooldown is suppressed
    sent3 = push_notifications.evaluate_and_dispatch_lpg_observation(
        conn,
        device=device,
        observation={"freshness": "fresh", "sample_at": (now_dt + timedelta(seconds=20)).isoformat(), "values": {"lpg_percent": 11.0}, "quality": {}},
        gas_info={"ppm_calibrated": True, "gas_condition": "normal", "estimated_ppm": 1.0},
    )
    assert sent3 == 0
    assert dispatched == ["lpg_low"]


def test_maintenance_schedule_sweep_queries_service_status_open(monkeypatch):
    monkeypatch.setattr(
        push_notifications,
        "_vapid_config",
        lambda: {"public_key": "pub", "private_key": "priv", "subject": "mailto:test@example.com"},
    )
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = []
    monkeypatch.setattr(push_notifications, "_database", _mock_db(conn))
    push_notifications.evaluate_due_maintenance_schedules_push(force=True)
    sql = conn.execute.call_args_list[0].args[0].lower()
    assert "service_status = 'open'" in sql
    assert "where status = 'active'" not in sql
