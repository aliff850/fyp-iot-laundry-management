"""Regression tests for Pi-first local device discovery, commissioning, pre-pairing isolation, and cloud fleet sync."""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from pi5.dashboard import dashboard
import gateway_config
from ingestion_worker import EdgeIngestionWorker
from sync_worker import EdgeSyncWorker


def test_unpaired_presence_registers_machine_discovery_with_category_and_hint():
    worker = EdgeIngestionWorker.__new__(EdgeIngestionWorker)
    worker.gateway_id = "gw-local-1"
    worker.branch_id = None
    worker.is_active = False
    worker.connection = None
    worker._pending_source_kind_hint = None

    executed = []

    class FakeCursor:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def execute(self, sql, params=()):
            executed.append((" ".join(sql.split()), params))

        def fetchone(self):
            return None

    class FakeConn:
        def __init__(self):
            self.committed = False
            self.rolled_back = False

        def cursor(self):
            return FakeCursor()

        def commit(self):
            self.committed = True

        def rollback(self):
            self.rolled_back = True

    conn = FakeConn()
    worker.get_db_connection = lambda: conn

    payload = {
        "device_id": "dryer-sim-02",
        "source_kind": "simulated",
        "boot_id": "boot-99",
        "sequence": 1,
        "data": {"state": "idle", "category": "dryer", "simulation": True},
    }
    msg = SimpleNamespace(
        topic="local/devices/dryer-sim-02/presence",
        payload=json.dumps(payload).encode("utf-8"),
    )
    worker.ingest_machine_presence(msg)

    assert conn.committed is True
    inserts = [(sql, params) for sql, params in executed if "INSERT INTO device_discoveries" in sql]
    assert len(inserts) == 1
    _cand_id, gw_id, src_id, proposed_type, ev_json = inserts[0][1]
    assert gw_id == "gw-local-1"
    assert src_id == "dryer-sim-02"
    assert proposed_type == "dryer"
    assert json.loads(ev_json)["source_kind_hint"] == "simulated"


def test_unpaired_approved_telemetry_is_isolated_as_pre_pairing_local():
    worker = EdgeIngestionWorker.__new__(EdgeIngestionWorker)
    worker.gateway_id = "gw-local-1"
    worker.branch_id = None
    worker.is_active = False
    worker.connection = None
    worker._pending_source_kind_hint = None
    worker._last_lpg_mode_by_source = {}
    worker._last_lpg_boot_id_by_source = {}
    worker.ensure_device_registered_or_discovered = lambda _c, _s, _d: True
    worker.apply_lpg_edge_state = lambda _c, _s, _d, _q: (None, None)
    worker._record_lpg_conditions = lambda *a, **kw: None

    executed = []

    class FakeCursor:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def execute(self, sql, params=()):
            executed.append((" ".join(sql.split()), params))

        def fetchone(self):
            return None

    class FakeConn:
        def __init__(self):
            self.committed = False

        def cursor(self):
            return FakeCursor()

        def commit(self):
            self.committed = True

        def rollback(self):
            pass

    conn = FakeConn()
    worker.get_db_connection = lambda: conn
    client = MagicMock()
    payload = {
        "device_id": "lpg-node-02",
        "boot_id": "boot-1",
        "sequence": 4,
        "recorded_at": "2026-12-07T04:00:00Z",
        "data": {"lpg_weight_kg": 10.0, "gross_weight_kg": 24.0, "voltage": 0.42},
    }
    msg = SimpleNamespace(
        topic="local/devices/lpg-node-02/telemetry",
        payload=json.dumps(payload).encode("utf-8"),
    )
    worker.on_message(client, None, msg)

    assert conn.committed is True
    telem_inserts = [params for sql, params in executed if "INSERT INTO sensor_telemetry" in sql]
    assert len(telem_inserts) == 1
    params = telem_inserts[0]
    assert params[1] == "gw-local-1"  # gateway_id set locally
    assert params[12] == -2  # is_synced = -2 (local only, never uploaded)
    assert params[13] == "pre_pairing_local"  # quarantine_reason


def test_dismissed_and_retired_devices_do_not_spam_discoveries():
    worker = EdgeIngestionWorker.__new__(EdgeIngestionWorker)
    worker.gateway_id = "gw-local-1"
    worker.branch_id = None
    worker.is_active = False

    executed = []

    class RetiredCursor:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def execute(self, sql, params=()):
            self.last_sql = sql
            executed.append((" ".join(sql.split()), params))

        def fetchone(self):
            if "FROM device_registry" in self.last_sql:
                return {"source_id": "washer-old", "status": "retired"}
            return None

    conn = SimpleNamespace(cursor=lambda: RetiredCursor())
    assert worker.ensure_device_registered_or_discovered(conn, "washer-old", {"state": "idle"}) is False
    assert not any("INSERT INTO device_discoveries" in sql for sql, _ in executed)


def test_sync_local_devices_uploads_pending_and_persists_config_revision(monkeypatch):
    worker = EdgeSyncWorker()
    worker.status = "active"
    worker.gateway_id = "gw-1"
    worker.branch_id = "branch-1"
    worker.credential = "secret-token"
    worker.config_revision = 2

    executed = []

    class ReadCursor:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def execute(self, sql, params=()):
            self.last_sql = sql

        def fetchall(self):
            return [
                {
                    "source_id": "lpg-node-02",
                    "device_type": "lpg_edge_node",
                    "source_kind": "physical",
                    "label": "Tank 2",
                    "capacity_kg": 14.0,
                    "capabilities": "{}",
                }
            ]

    class WriteCursor:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def execute(self, sql, params=()):
            executed.append((" ".join(sql.split()), params))

    read_conn = SimpleNamespace(cursor=lambda: ReadCursor())
    write_conn = MagicMock()
    write_conn.open = True
    write_conn.cursor.return_value = WriteCursor()

    monkeypatch.setattr(worker, "get_state_db_connection", lambda: read_conn)
    monkeypatch.setattr(worker, "get_db_connection", lambda: write_conn)
    worker.session = MagicMock()
    resp = MagicMock(status_code=200)
    resp.json.return_value = {
        "devices": [
            {
                "cloud_device_id": "cloud-dev-99",
                "source_id": "lpg-node-02",
                "device_type": "lpg_edge_node",
                "source_kind": "physical",
                "label": "Tank 2",
                "status": "active",
                "capacity_kg": 14.0,
                "capabilities": {},
            }
        ],
        "rejected": [],
        "config_revision": 3,
    }
    worker.session.post.return_value = resp

    count = worker.sync_local_devices()
    assert count == 1
    assert worker.config_revision == 3
    assert any("SET config_revision=%s" in sql and params == (3, "gw-1") for sql, params in executed)
    assert any("cloud_sync_state='synced'" in sql for sql, _ in executed)


def test_local_setup_endpoints_enforce_installer_auth_and_post_sync_lock(monkeypatch):
    monkeypatch.setattr(dashboard, "INSTALLER_CODE_HASH", "scrypt:32768:8:1$fake$hash")
    monkeypatch.setattr(dashboard, "SETUP_CSRF_SECRET", "test-csrf-secret-value-1234567890")
    monkeypatch.setattr(dashboard.app, "secret_key", "test-session-secret-value-1234567890")
    monkeypatch.setattr(dashboard, "_sync_credentials_from_disk", lambda: None)

    client = dashboard.app.test_client()
    # Unauthenticated request must fail closed
    assert client.get("/api/setup/devices").status_code == 401

    with client.session_transaction() as sess:
        sess["installer"] = True
        sess["installer_expires_at"] = time.time() + 1800

    csrf = dashboard._csrf_token()
    monkeypatch.setattr(
        gateway_config,
        "ensure_local_gateway_binding",
        lambda _conn: {"gateway_id": "gw-1", "status": "active", "branch_id": "b-1", "config_revision": 2},
    )

    class SyncedDeviceCursor:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def execute(self, sql, params=()):
            self.last_sql = sql

        def fetchone(self):
            return {"source_id": "lpg-node-01", "status": "active", "cloud_sync_state": "synced", "label": "Tank 1"}

    conn = MagicMock()
    conn.cursor.return_value = SyncedDeviceCursor()
    monkeypatch.setattr(dashboard, "get_db_connection", lambda: conn)

    # Post-sync edit and retire must be rejected (HTTP 409) to enforce single write authority
    headers = {"Origin": "http://localhost", "X-Setup-CSRF": csrf, "X-Requested-With": "fetch"}
    patch_res = client.patch(
        "/api/setup/devices/lpg-node-01",
        json={"device_type": "lpg_edge_node", "source_kind": "physical", "label": "Rename"},
        headers=headers,
    )
    assert patch_res.status_code == 409

    retire_res = client.post(
        "/api/setup/devices/lpg-node-01/retire",
        headers=headers,
    )
    assert retire_res.status_code == 409
