"""Unit tests for branch-agnostic local/devices/<source_id>/... MQTT topic parsing."""

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pymysql

PI5_ROOT = Path(__file__).resolve().parent.parent
if str(PI5_ROOT) not in sys.path:
    sys.path.insert(0, str(PI5_ROOT))

import ingestion_worker


class _FakeCursor:
    def __init__(self, row=None):
        self._row = row

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def execute(self, sql, params=None):
        self.last_sql = sql

    def fetchone(self):
        return self._row


class _FakeConnection:
    def __init__(self, cursor_factory, raise_on_insert=False):
        self._cursor_factory = cursor_factory
        self._raise_on_insert = raise_on_insert
        self.committed = False
        self.rolled_back = False

    def cursor(self):
        return self._cursor_factory(self._raise_on_insert)

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True


def _make_worker():
    worker = ingestion_worker.EdgeIngestionWorker.__new__(ingestion_worker.EdgeIngestionWorker)
    worker.gateway_id = "gw-1"
    worker.branch_id = "dbf2290f-9cc3-4c9b-85fc-b9496f0840f6"
    worker.is_active = True
    worker.connection = None
    worker.hysteresis_tracker = ingestion_worker.lpg_interpreter.HysteresisStateTracker()
    worker._last_lpg_mode_by_source = {}
    worker.ensure_device_registered_or_discovered = lambda _conn, _sid, _data: True
    worker.apply_lpg_edge_state = lambda _conn, _sid, _data, _q: (None, None)
    worker._record_lpg_conditions = lambda *args, **kwargs: None
    return worker


def test_parse_device_topic_accepts_local_and_legacy_namespaces():
    worker = ingestion_worker.EdgeIngestionWorker.__new__(ingestion_worker.EdgeIngestionWorker)
    worker.branch_id = "dbf2290f-9cc3-4c9b-85fc-b9496f0840f6"

    # Branch-agnostic local/devices/<source_id>/<kind>
    assert worker.parse_device_topic("local/devices/esp32-lpg-01/telemetry", "telemetry") == "esp32-lpg-01"
    assert worker.parse_device_topic("local/devices/washer-sim-01/presence", "presence") == "washer-sim-01"
    assert worker.parse_device_topic("local/devices/washer-sim-01/cycle-events", "cycle-events") == "washer-sim-01"
    assert worker.parse_topic_device("local/devices/esp32-lpg-01/telemetry") == "esp32-lpg-01"

    # Legacy branches/<branch_id>/devices/<source_id>/<kind>
    assert (
        worker.parse_device_topic(
            "branches/dbf2290f-9cc3-4c9b-85fc-b9496f0840f6/devices/esp32-lpg-01/telemetry",
            "telemetry",
        )
        == "esp32-lpg-01"
    )

    # Wrong branch or wrong kind rejected
    assert (
        worker.parse_device_topic(
            "branches/00000000-0000-0000-0000-000000000000/devices/esp32-lpg-01/telemetry",
            "telemetry",
        )
        is None
    )
    assert worker.parse_device_topic("local/devices/esp32-lpg-01/presence", "telemetry") is None


def test_telemetry_ack_publishes_to_local_and_legacy_topics_on_commit():
    worker = _make_worker()
    fake_conn = _FakeConnection(lambda _r: _FakeCursor())
    worker.get_db_connection = lambda: fake_conn
    client = MagicMock()
    payload = {
        "device_id": "washer-sim-01",
        "boot_id": "boot-abc",
        "sequence": 44172,
        "recorded_at": "2026-12-04T04:00:00Z",
        "data": {"category": "washer", "state": "idle"},
    }
    msg = SimpleNamespace(
        topic="local/devices/washer-sim-01/telemetry",
        payload=json.dumps(payload).encode("utf-8"),
    )

    worker.on_message(client, None, msg)

    assert fake_conn.committed is True
    expected_ack = json.dumps({"boot_id": "boot-abc", "sequence": 44172})
    published = [(c.args[0], c.args[1], c.kwargs.get("qos")) for c in client.publish.call_args_list]
    assert ("local/devices/washer-sim-01/telemetry-acks", expected_ack, 1) in published
    assert (
        "branches/dbf2290f-9cc3-4c9b-85fc-b9496f0840f6/devices/washer-sim-01/telemetry-acks",
        expected_ack,
        1,
    ) in published


def test_telemetry_ack_publishes_to_local_and_legacy_topics_on_duplicate_integrity_error():
    worker = _make_worker()
    sensor_data = {"category": "washer", "state": "idle"}

    class _DupCursor(_FakeCursor):
        def execute(self, sql, params=None):
            if "INSERT INTO sensor_telemetry" in sql:
                raise pymysql.err.IntegrityError(1062, "Duplicate entry")

    fake_conn = _FakeConnection(lambda _r: _DupCursor(row={"data_payload": json.dumps(sensor_data)}))
    worker.get_db_connection = lambda: fake_conn
    worker.connection = fake_conn
    client = MagicMock()
    payload = {
        "device_id": "washer-sim-01",
        "boot_id": "boot-abc",
        "sequence": 44172,
        "recorded_at": "2026-12-04T04:00:00Z",
        "data": sensor_data,
    }
    msg = SimpleNamespace(
        topic="local/devices/washer-sim-01/telemetry",
        payload=json.dumps(payload).encode("utf-8"),
    )

    worker.on_message(client, None, msg)

    assert fake_conn.rolled_back is True
    expected_ack = json.dumps({"boot_id": "boot-abc", "sequence": 44172})
    published = [(c.args[0], c.args[1], c.kwargs.get("qos")) for c in client.publish.call_args_list]
    assert ("local/devices/washer-sim-01/telemetry-acks", expected_ack, 1) in published
    assert (
        "branches/dbf2290f-9cc3-4c9b-85fc-b9496f0840f6/devices/washer-sim-01/telemetry-acks",
        expected_ack,
        1,
    ) in published


def test_apply_lpg_edge_state_publishes_retained_tare_and_capacity_updates():
    worker = ingestion_worker.EdgeIngestionWorker.__new__(ingestion_worker.EdgeIngestionWorker)
    worker.gateway_id = "gw-1"
    worker.branch_id = "dbf2290f-9cc3-4c9b-85fc-b9496f0840f6"
    worker.is_active = True
    worker.hysteresis_tracker = ingestion_worker.lpg_interpreter.HysteresisStateTracker()
    worker._last_lpg_mode_by_source = {}
    worker._last_lpg_boot_id_by_source = {}
    worker.client = MagicMock()

    state = {
        "cfg": {
            "mq6_vcc_v": 5.0,
            "mq6_rl_kohm": 20.0,
            "mq6_divider_ratio": 1.0,
            "mq6_ro_kohm": 10.0,
            "mq6_baseline_v": 0.45,
            "gas_warn_ppm": 20.0,
            "gas_crit_ppm": 80.0,
            "cylinder_tare_kg": 15.2,
            "rated_capacity_kg": 14.0,
        },
        "maint": {"session_id": "sess-1", "session_kind": "tank_swap"},
        "dev": {"capacity_kg": 14.0},
    }

    class _LpgCursor:
        def __init__(self):
            self._row = None

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def execute(self, sql, params=None):
            if "FROM lpg_node_config" in sql:
                self._row = state["cfg"]
            elif "FROM lpg_maintenance_sessions" in sql:
                self._row = state["maint"]
            elif "FROM device_registry" in sql:
                self._row = state["dev"]
            else:
                self._row = None

        def fetchone(self):
            return self._row

    conn = _FakeConnection(lambda _r: _LpgCursor())

    # 1. Initial publish sends mode, paused, tare_kg, and rated_capacity_kg (retained, QoS 1)
    sensor_data = {"gross_weight_kg": 22.2, "voltage": 0.45}
    quality = {}
    worker.apply_lpg_edge_state(conn, "lpg-node-01", sensor_data, quality)
    assert sensor_data["lpg_weight_kg"] == 7.0
    assert sensor_data["lpg_percent"] == 50.0
    assert worker.client.publish.call_count == 2
    first_payload = json.loads(worker.client.publish.call_args_list[0].args[1])
    assert first_payload == {
        "mode": "maintenance",
        "paused": True,
        "tare_kg": 15.2,
        "rated_capacity_kg": 14.0,
        "buzzer_enabled": True,
        "buzzer_warn_v": 1.42,
        "buzzer_alarm_v": 2.07,
    }
    assert worker.client.publish.call_args_list[0].kwargs.get("retain") is True
    assert worker.client.publish.call_args_list[0].kwargs.get("qos") == 1

    # 2. Unchanged state suppresses redundant publish
    worker.client.publish.reset_mock()
    worker.apply_lpg_edge_state(conn, "lpg-node-01", {"gross_weight_kg": 22.2, "voltage": 0.45}, {})
    assert worker.client.publish.call_count == 0

    # 3. Updating tare/capacity while STILL in maintenance mode triggers fresh retained publish
    state["cfg"] = {**state["cfg"], "cylinder_tare_kg": 0.4, "rated_capacity_kg": 5.0}
    updated_data = {"gross_weight_kg": 2.9, "voltage": 0.45}
    worker.apply_lpg_edge_state(conn, "lpg-node-01", updated_data, {})
    assert updated_data["lpg_weight_kg"] == 2.5
    assert updated_data["lpg_percent"] == 50.0
    assert worker.client.publish.call_count == 2
    second_payload = json.loads(worker.client.publish.call_args_list[0].args[1])
    assert second_payload == {
        "mode": "maintenance",
        "paused": True,
        "tare_kg": 0.4,
        "rated_capacity_kg": 5.0,
        "buzzer_enabled": True,
        "buzzer_warn_v": 1.42,
        "buzzer_alarm_v": 2.07,
    }
