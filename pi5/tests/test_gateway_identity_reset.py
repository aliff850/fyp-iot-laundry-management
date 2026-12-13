"""Regression tests for Pi 5 gateway revocation continuity, atomic identity rotation, and re-pairing."""

import json
import os
import tempfile
from unittest.mock import MagicMock

from werkzeug.security import generate_password_hash

from pi5 import demo_terminal_bridge, gateway_config, ingestion_worker, machine_dispatcher
from pi5.dashboard import dashboard
from pi5.sync_worker import EdgeSyncWorker


def _configure_setup_auth(monkeypatch):
    monkeypatch.setattr(dashboard, "INSTALLER_CODE_HASH", generate_password_hash("INSTALL-42"))
    monkeypatch.setattr(dashboard, "SETUP_USERNAME", "installer")
    monkeypatch.setattr(dashboard, "SETUP_CSRF_SECRET", "reset-test-csrf")
    monkeypatch.setattr(dashboard, "CLOUD_API_BASE", "https://api.example.test")


def _setup_headers():
    return {
        "Authorization": "Bearer INSTALL-42",
        "Origin": "http://localhost",
        "X-Setup-CSRF": dashboard._csrf_token(),
    }


def test_reset_local_gateway_identity_commits_db_before_swapping_credentials_and_keeps_devices():
    with tempfile.TemporaryDirectory() as tmpdir:
        cred_path = os.path.join(tmpdir, ".spinsense_gateway.json")
        old_id, old_cred = gateway_config.get_or_create_gateway_credentials(cred_path)

        events = []
        executed = []

        class FakeCursor:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def execute(self, sql, params=None):
                executed.append((" ".join(sql.lower().split()), params))

        class FakeConn:
            def cursor(self):
                return FakeCursor()

            def commit(self):
                # At DB commit time, credential file MUST still contain old_id
                with open(cred_path, "r", encoding="utf-8") as fh:
                    assert json.load(fh)["gateway_id"] == old_id
                events.append("db_commit")

            def rollback(self):
                events.append("db_rollback")

        res = gateway_config.reset_local_gateway_identity(
            FakeConn(), keep_devices=True, filepath=cred_path
        )
        assert res["previous_gateway_id"] == old_id
        assert res["gateway_id"] != old_id
        assert res["credential"] != old_cred
        assert res["status"] == "unpaired"
        assert res["keep_devices"] is True
        assert events == ["db_commit"]

        stored_id, stored_cred = gateway_config.get_stored_gateway_credentials(cred_path)
        assert stored_id == res["gateway_id"]
        assert stored_cred == res["credential"]

        sql_joined = "\n".join(s for s, _ in executed)
        assert "update sensor_telemetry set is_synced=-2" in sql_joined
        assert "update machine_cycles set cloud_eligible=0" in sql_joined
        assert "update edge_incident_outbox set is_synced=-2" in sql_joined
        assert "update device_registry set gateway_id=%s, cloud_device_id=null" in sql_joined
        assert "cloud_sync_state='pending_sync'" in sql_joined
        assert "update lpg_node_config set gateway_id=%s, gas_warn_ppm=20.0, gas_crit_ppm=80.0" in sql_joined


def test_reset_local_gateway_identity_clear_devices_deletes_local_hardware_rows():
    with tempfile.TemporaryDirectory() as tmpdir:
        cred_path = os.path.join(tmpdir, ".spinsense_gateway.json")
        old_id, _ = gateway_config.get_or_create_gateway_credentials(cred_path)
        executed = []

        class FakeCursor:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def execute(self, sql, params=None):
                executed.append(" ".join(sql.lower().split()))

        class FakeConn:
            def cursor(self):
                return FakeCursor()

            def commit(self):
                pass

            def rollback(self):
                pass

        res = gateway_config.reset_local_gateway_identity(
            FakeConn(), keep_devices=False, filepath=cred_path
        )
        assert res["keep_devices"] is False
        assert res["gateway_id"] != old_id
        for tbl in ("device_registry", "device_discoveries", "lpg_node_config", "machine_presence", "lpg_presence"):
            assert any(f"delete from {tbl} where gateway_id=%s" in s for s in executed)


def test_revoked_cloud_gateway_keeps_local_ingestion_dispatch_and_terminal_running(monkeypatch):
    state = {"gateway_id": "gw-revoked-1", "branch_id": "branch-a", "status": "revoked"}

    # 1. Ingestion worker keeps subscribing to local/devices/+ when revoked
    worker = ingestion_worker.EdgeIngestionWorker()
    worker.client = MagicMock()
    worker._subscribed_branch = "branch-a"
    worker._subscribed_local = False
    monkeypatch.setattr(worker, "get_state_db_connection", lambda: MagicMock())
    monkeypatch.setattr(gateway_config, "get_stored_gateway_credentials", lambda: ("gw-revoked-1", "a" * 64))
    monkeypatch.setattr(gateway_config, "load_gateway_db_state", lambda conn, gw_id: state)

    worker.refresh_gateway_state()
    assert worker.is_active is False
    assert worker._subscribed_local is True
    assert worker._subscribed_branch is None
    sub_topics = [c.args[0] for c in worker.client.subscribe.call_args_list]
    assert "local/devices/+/telemetry" in sub_topics
    assert "local/devices/+/cycle-events" in sub_topics
    assert "local/devices/+/presence" in sub_topics

    # 2. Machine dispatcher & terminal bridge keep running locally while revoked
    monkeypatch.setattr(machine_dispatcher.gateway_config, "get_stored_gateway_credentials", lambda: ("gw-revoked-1", "a" * 64))
    monkeypatch.setattr(machine_dispatcher.gateway_config, "load_gateway_db_state", lambda conn, gw_id: state)
    assert machine_dispatcher.active_binding(MagicMock())["gateway_id"] == "gw-revoked-1"

    monkeypatch.setattr(demo_terminal_bridge.gateway_config, "get_stored_gateway_credentials", lambda: ("gw-revoked-1", "a" * 64))
    monkeypatch.setattr(demo_terminal_bridge.gateway_config, "load_gateway_db_state", lambda conn, gw_id: state)
    assert demo_terminal_bridge.binding(MagicMock())["gateway_id"] == "gw-revoked-1"


def test_setup_gateway_endpoint_detects_cloud_revocation_immediately(monkeypatch):
    _configure_setup_auth(monkeypatch)
    fake_conn = MagicMock()
    monkeypatch.setattr(dashboard, "get_db_connection", lambda: fake_conn)
    monkeypatch.setattr(dashboard.gateway_config, "get_or_create_gateway_credentials", lambda: ("gw-1", "c" * 64))
    states = [
        {"gateway_id": "gw-1", "organization_id": "org-1", "branch_id": "branch-a", "status": "active", "config_revision": 2},
        {"gateway_id": "gw-1", "organization_id": "org-1", "branch_id": "branch-a", "status": "revoked", "config_revision": 2},
    ]
    monkeypatch.setattr(dashboard.gateway_config, "load_gateway_db_state", lambda conn, gw_id: states.pop(0))
    save_mock = MagicMock()
    monkeypatch.setattr(dashboard.gateway_config, "save_gateway_db_state", save_mock)
    monkeypatch.setattr(
        dashboard.requests,
        "get",
        lambda *a, **kw: MagicMock(
            status_code=200,
            json=lambda: {"status": "revoked", "organization_id": "org-1", "branch_id": "branch-a"},
        ),
    )

    resp = dashboard.app.test_client().get("/api/setup/gateway", headers={"Authorization": "Bearer INSTALL-42"})
    assert resp.status_code == 200
    assert resp.get_json()["status"] == "revoked"
    save_mock.assert_called_once()


def test_reset_gateway_endpoint_guards_active_cloud_and_supports_force(monkeypatch):
    _configure_setup_auth(monkeypatch)
    fake_conn = MagicMock()
    monkeypatch.setattr(dashboard, "get_db_connection", lambda: fake_conn)
    monkeypatch.setattr(dashboard.gateway_config, "get_or_create_gateway_credentials", lambda: ("gw-1", "c" * 64))
    monkeypatch.setattr(
        dashboard.gateway_config,
        "load_gateway_db_state",
        lambda conn, gw_id: {"gateway_id": "gw-1", "organization_id": "org-1", "branch_id": "branch-a", "status": "active", "config_revision": 1},
    )
    monkeypatch.setattr(dashboard.gateway_config, "save_gateway_db_state", MagicMock())
    monkeypatch.setattr(
        dashboard.requests,
        "get",
        lambda *a, **kw: MagicMock(
            status_code=200,
            json=lambda: {"status": "active", "organization_id": "org-1", "branch_id": "branch-a", "config_revision": 1},
        ),
    )
    reset_mock = MagicMock(return_value={"gateway_id": "gw-2", "credential": "d" * 64, "keep_devices": True})
    monkeypatch.setattr(dashboard.gateway_config, "reset_local_gateway_identity", reset_mock)

    client = dashboard.app.test_client()
    blocked = client.post("/api/setup/reset-gateway", json={"clear_devices": False}, headers=_setup_headers())
    assert blocked.status_code == 409
    assert blocked.get_json()["requires_force"] is True
    reset_mock.assert_not_called()

    forced = client.post("/api/setup/reset-gateway", json={"clear_devices": False, "force": True}, headers=_setup_headers())
    assert forced.status_code == 200
    assert forced.get_json()["gateway_id"] == "gw-2"
    reset_mock.assert_called_once()


def test_pair_gateway_auto_rotates_revoked_identity_before_claiming_new_branch(monkeypatch):
    _configure_setup_auth(monkeypatch)
    fake_conn = MagicMock()
    monkeypatch.setattr(dashboard, "get_db_connection", lambda: fake_conn)
    monkeypatch.setattr(dashboard.gateway_config, "get_or_create_gateway_credentials", lambda: ("gw-old", "a" * 64))
    monkeypatch.setattr(
        dashboard.gateway_config,
        "load_gateway_db_state",
        lambda conn, gw_id: {"gateway_id": "gw-old", "organization_id": "org-1", "branch_id": "branch-a", "status": "revoked", "config_revision": 3},
    )
    reset_mock = MagicMock(return_value={"gateway_id": "gw-new", "credential": "b" * 64, "keep_devices": True})
    monkeypatch.setattr(dashboard.gateway_config, "reset_local_gateway_identity", reset_mock)
    monkeypatch.setattr(dashboard.gateway_config, "save_gateway_db_state", MagicMock())

    posted_payloads = []

    def _fake_post(url, json=None, timeout=10):
        posted_payloads.append(json)
        return MagicMock(
            status_code=200,
            json=lambda: {
                "status": "awaiting_confirmation",
                "organization_id": "org-1",
                "branch_id": "branch-b",
                "verification_fingerprint": "SPIN-ABCD",
                "confirmation_expires_at": "2026-12-14T00:00:00+00:00",
            },
        )

    monkeypatch.setattr(dashboard.requests, "post", _fake_post)

    resp = dashboard.app.test_client().post(
        "/api/setup/pair",
        json={"code": "ABCD-EFGH-JKLM"},
        headers=_setup_headers(),
    )
    assert resp.status_code == 200
    reset_mock.assert_called_once_with(fake_conn, keep_devices=True)
    assert posted_payloads[0]["gateway_id"] == "gw-new"
    assert posted_payloads[0]["credential"] == "b" * 64
    assert resp.get_json()["branch_id"] == "branch-b"


def test_sync_worker_clears_caches_and_refreshes_on_403_from_lpg_presence(monkeypatch):
    worker = EdgeSyncWorker()
    worker.gateway_id = "gw-1"
    worker.credential = "c" * 64
    worker.status = "active"
    worker.last_machine_state["washer-sim-01"] = ("boot-1", 5)
    worker.last_lpg_presence_push["lpg-node-01"] = {"sequence": 10}
    worker.last_lpg_state_digest = "digest-1"

    refresh_mock = MagicMock()
    monkeypatch.setattr(worker, "refresh_cloud_gateway_status", refresh_mock)
    assert worker._handle_http_forbidden(403) is True
    refresh_mock.assert_called_once()

    worker._clear_sync_caches()
    assert worker.last_machine_state == {}
    assert worker.last_lpg_presence_push == {}
    assert worker.last_lpg_state_digest is None
