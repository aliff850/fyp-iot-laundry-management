"""Focused tests for protected organization-wide and branch-scoped notifications."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
from unittest.mock import MagicMock
from uuid import UUID

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest

import main
import notifications

USER = UUID("11111111-1111-1111-1111-111111111111")
ORG = UUID("33333333-3333-3333-3333-333333333333")
BRANCH_A = UUID("44444444-4444-4444-4444-444444444444")
BRANCH_B = UUID("55555555-5555-5555-5555-555555555555")
DEV_M1 = UUID("66666666-6666-6666-6666-666666666666")
DEV_L1 = UUID("77777777-7777-7777-7777-777777777777")
CYCLE_1 = UUID("88888888-8888-8888-8888-888888888888")
REC_1 = UUID("99999999-9999-9999-9999-999999999999")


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


def test_owner_receives_multi_branch_machine_and_lpg_events_with_branch_names(monkeypatch):
    now = datetime.now(timezone.utc)
    recent = now - timedelta(seconds=8)
    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [
            {"id": BRANCH_A, "name": "MSU Shah Alam"},
            {"id": BRANCH_B, "name": "Subang Jaya"},
        ],
        [
            {
                "id": DEV_M1,
                "branch_id": BRANCH_A,
                "source_id": "washer-01",
                "device_type": "washer",
                "source_kind": "simulated",
                "label": "Washer 01",
                "status": "active",
                "cloud_seen_at": recent,
                "gateway_seen_at": recent,
                "state_payload": {
                    "state": "ERROR",
                    "fault_code": "E14",
                    "settings": {"program_id": "quick", "price_myr": "12.00"},
                    "programs": {"quick": {"name": "Express", "price_myr": "12.00"}},
                },
            }
        ],
        [
            {
                "cycle_id": CYCLE_1,
                "branch_id": BRANCH_A,
                "source_id": "washer-01",
                "label": "Washer 01",
                "program_id": "standard",
                "running_seconds": 1800,
                "outcome": "completed",
                "started_at": now - timedelta(minutes=35),
                "finished_at": now - timedelta(minutes=5),
            }
        ],
        [],
        [],
        [],
        [
            {
                "id": DEV_L1,
                "branch_id": BRANCH_B,
                "source_id": "esp32-lpg-01",
                "source_kind": "physical",
                "label": "LPG Node 01",
                "capacity_kg": 14.0,
                "status": "active",
                "record_id": REC_1,
                "gateway_receipt_at": recent,
                "source_recorded_at": recent,
                "cloud_received_at": recent,
                "payload": {"lpg_percent": 3.5, "estimated_ppm": 950},
                "quality": {
                    "source_time_quality": "device_reported",
                    "weight_valid": True,
                    "ppm_calibrated": True,
                    "gas_condition": "warning",
                },
            }
        ],
        [],
        [],
    ]
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(notifications, "_membership", lambda _conn, _uid: _member("owner", "active"))

    res = notifications.get_notifications(category="all", branch_id=None, limit=100, user={"id": USER})

    assert res["organization_id"] == str(ORG)
    assert res["role"] == "owner"
    assert len(res["branches"]) == 2
    assert len(res["devices"]) == 2
    assert {d["branch_name"] for d in res["devices"]} == {"MSU Shah Alam", "Subang Jaya"}

    by_kind = {e["kind"]: e for e in res["events"]}
    assert by_kind["machine_fault"]["branch_id"] == str(BRANCH_A)
    assert by_kind["machine_fault"]["branch_name"] == "MSU Shah Alam"
    assert by_kind["machine_completed"]["branch_name"] == "MSU Shah Alam"
    assert by_kind["lpg_critical"]["branch_id"] == str(BRANCH_B)
    assert by_kind["lpg_critical"]["branch_name"] == "Subang Jaya"
    assert by_kind["lpg_gas_warning"]["branch_name"] == "Subang Jaya"
    assert "price_myr" not in json.dumps(res)


def test_machine_specialist_scoped_to_machines_and_blocked_from_lpg(monkeypatch):
    now = datetime.now(timezone.utc)
    recent = now - timedelta(seconds=10)
    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [{"id": BRANCH_A, "name": "MSU Shah Alam"}],
        [
            {
                "id": DEV_M1,
                "branch_id": BRANCH_A,
                "source_id": "washer-01",
                "device_type": "washer",
                "source_kind": "simulated",
                "label": "Washer 01",
                "status": "active",
                "cloud_seen_at": recent,
                "gateway_seen_at": recent,
                "state_payload": {
                    "state": "RUNNING",
                    "settings": {"program_id": "quick", "price_myr": "9.50"},
                    "programs": {"quick": {"price_myr": "9.50"}},
                },
            }
        ],
        [],
        [],
        [],
        [],
        [],
    ]
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(
        notifications, "_membership", lambda _conn, _uid: _member("machine_maintenance", "active")
    )

    res = notifications.get_notifications(category="all", branch_id=None, limit=100, user={"id": USER})
    assert [e["category"] for e in res["events"]] == ["machine"]
    assert res["events"][0]["kind"] == "machine_running"
    assert res["events"][0]["branch_name"] == "MSU Shah Alam"
    assert "price_myr" not in json.dumps(res)

    with pytest.raises(HTTPException) as exc:
        notifications.get_notifications(category="lpg", branch_id=None, limit=100, user={"id": USER})
    assert exc.value.status_code == 403


def test_lpg_specialist_blocked_from_machines_and_unassigned_branch(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = [{"id": BRANCH_A, "name": "MSU Shah Alam"}]
    conn.execute.return_value.fetchone.return_value = {"1": 1}
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(
        notifications, "_membership", lambda _conn, _uid: _member("lpg_maintenance", "active")
    )

    with pytest.raises(HTTPException) as cat_exc:
        notifications.get_notifications(category="machine", branch_id=None, limit=100, user={"id": USER})
    assert cat_exc.value.status_code == 403

    with pytest.raises(HTTPException) as branch_exc:
        notifications.get_notifications(category="lpg", branch_id=BRANCH_B, limit=100, user={"id": USER})
    assert branch_exc.value.status_code == 403


def test_inactive_member_rejected_and_route_not_retired(monkeypatch):
    conn = MagicMock()
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(notifications, "_membership", lambda _conn, _uid: _member("owner", "pending"))

    with pytest.raises(HTTPException) as exc:
        notifications.get_notifications(category="all", branch_id=None, limit=100, user={"id": USER})
    assert exc.value.status_code == 403

    main.app.dependency_overrides[notifications._user] = lambda: {"id": USER}
    try:
        client = TestClient(main.app)
        resp = client.get("/notifications")
        assert resp.status_code == 403
    finally:
        main.app.dependency_overrides.clear()


def test_lowercase_esp32_states_and_durable_fault_incidents_logged_without_duplicates(monkeypatch):
    now = datetime.now(timezone.utc)
    recent = now - timedelta(seconds=6)
    opened_earlier = now - timedelta(minutes=8)
    inc_active = UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    inc_cleared = UUID("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")

    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [{"id": BRANCH_A, "name": "MSU Shah Alam"}],
        [
            {
                "id": DEV_M1,
                "branch_id": BRANCH_A,
                "source_id": "washer-sim-01",
                "device_type": "washer",
                "source_kind": "simulated",
                "label": "Demo Washer 01",
                "status": "active",
                "cloud_seen_at": recent,
                "gateway_seen_at": recent,
                "active_incident_id": inc_active,
                "state_payload": {
                    "state": "error",
                    "fault_code": "E01",
                },
            },
            {
                "id": DEV_L1,
                "branch_id": BRANCH_A,
                "source_id": "dryer-sim-01",
                "device_type": "dryer",
                "source_kind": "simulated",
                "label": "Demo Dryer 01",
                "status": "active",
                "cloud_seen_at": recent,
                "gateway_seen_at": recent,
                "active_incident_id": None,
                "state_payload": {
                    "state": "maintenance",
                    "fault_code": "E04",
                },
            },
        ],
        [],
        [],
        [],
        [],
        [
            {
                "id": inc_active,
                "branch_id": BRANCH_A,
                "source_id": "washer-sim-01",
                "asset_name": "Demo Washer 01",
                "domain": "machine",
                "condition_key": "machine_fault",
                "severity": "critical",
                "edge_condition_state": "active",
                "workflow_state": "open",
                "fault_code": "E01",
                "summary": "Machine fault active: E01 — Water Inlet Failure",
                "opened_at": recent,
                "last_sample_at": recent,
            },
            {
                "id": inc_cleared,
                "branch_id": BRANCH_A,
                "source_id": "dryer-sim-01",
                "asset_name": "Demo Dryer 01",
                "domain": "machine",
                "condition_key": "machine_fault",
                "severity": "critical",
                "edge_condition_state": "cleared",
                "workflow_state": "open",
                "fault_code": "E04",
                "summary": "Machine fault active: E04 — Heater / Thermal Cutoff",
                "opened_at": opened_earlier,
                "last_sample_at": recent,
            },
        ],
    ]
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(
        notifications, "_membership", lambda _conn, _uid: _member("machine_maintenance", "active")
    )

    res = notifications.get_notifications(category="all", branch_id=None, limit=100, user={"id": USER})

    washer_dev = next(d for d in res["devices"] if d["source_id"] == "washer-sim-01")
    dryer_dev = next(d for d in res["devices"] if d["source_id"] == "dryer-sim-01")
    assert washer_dev["state"] == "ERROR"
    assert washer_dev["maintenance_mode"] is False
    assert dryer_dev["state"] == "MAINTENANCE"
    assert dryer_dev["maintenance_mode"] is True

    # Covered live fault for inc_active is deduplicated into the durable incident entry;
    # dryer emits both its active maintenance notice and its durable historical fault.
    event_ids = [ev["id"] for ev in res["events"]]
    assert f"incident:{inc_active}" in event_ids
    assert f"live:{BRANCH_A}:machine:washer-sim-01:error" not in event_ids
    assert f"live:{BRANCH_A}:machine:dryer-sim-01:maintenance" in event_ids
    assert f"incident:{inc_cleared}" in event_ids

    fault_events = [ev for ev in res["events"] if ev["kind"] == "machine_fault"]
    assert len(fault_events) == 2
    assert fault_events[0]["incident_id"] == str(inc_active)
    maint_event = next(ev for ev in res["events"] if ev["kind"] == "machine_maintenance")
    assert maint_event["severity"] == "warning"
    assert "E04" in maint_event["detail"]


def test_durable_machine_and_lpg_maintenance_history_shown_after_returning_to_idle(monkeypatch):
    now = datetime.now(timezone.utc)
    recent = now - timedelta(seconds=5)
    maint_started = now - timedelta(minutes=12)
    maint_logged = now - timedelta(minutes=6)
    lpg_started = now - timedelta(minutes=20)
    lpg_completed = now - timedelta(minutes=10)
    cmd_id = UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")
    log_id = UUID("dddddddd-dddd-dddd-dddd-dddddddddddd")
    lpg_sess_id = UUID("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee")

    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [{"id": BRANCH_A, "name": "MSU Shah Alam"}],
        # Machine is now idle, so no live:...:maintenance is emitted
        [
            {
                "id": DEV_M1,
                "branch_id": BRANCH_A,
                "source_id": "washer-sim-01",
                "device_type": "washer",
                "source_kind": "simulated",
                "label": "Demo Washer 01",
                "status": "active",
                "cloud_seen_at": recent,
                "gateway_seen_at": recent,
                "active_incident_id": None,
                "state_payload": {"state": "idle", "fault_code": None},
            }
        ],
        [],
        # Succeeded start_maintenance command
        [
            {
                "id": cmd_id,
                "branch_id": BRANCH_A,
                "source_id": "washer-sim-01",
                "label": "Demo Washer 01",
                "issued_at": maint_started,
                "result_at": maint_started + timedelta(seconds=2),
                "actor_name": "Ali Tech",
                "active_incident_id": None,
            }
        ],
        [],
        # Completed maintenance work log
        [
            {
                "id": log_id,
                "reference_code": "MNT-998877",
                "branch_id": BRANCH_A,
                "source_id": "washer-sim-01",
                "asset_name": "Demo Washer 01",
                "incident_id": None,
                "error_code": "E01",
                "technician_name": "Ali Tech",
                "outcome": "completed",
                "created_at": maint_logged,
            }
        ],
        # LPG node active
        [
            {
                "id": DEV_L1,
                "branch_id": BRANCH_A,
                "source_id": "esp32-lpg-01",
                "source_kind": "physical",
                "label": "Main Tank",
                "capacity_kg": 14.0,
                "status": "active",
                "record_id": REC_1,
                "gateway_receipt_at": recent,
                "source_recorded_at": recent,
                "cloud_received_at": recent,
                "payload": {"lpg_percent": 92.0},
                "quality": {"source_time_quality": "device_reported", "weight_valid": True},
                "active_incident_id": None,
            }
        ],
        # Completed LPG maintenance session
        [
            {
                "id": lpg_sess_id,
                "branch_id": BRANCH_A,
                "source_id": "esp32-lpg-01",
                "label": "Main Tank",
                "status": "completed",
                "started_by_label": "Owner Admin",
                "completed_by_label": "Owner Admin",
                "service_note": "Swapped cylinder",
                "started_at": lpg_started,
                "completed_at": lpg_completed,
            }
        ],
        [],
    ]
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(notifications, "_membership", lambda _conn, _uid: _member("owner", "active"))

    res = notifications.get_notifications(category="all", branch_id=None, limit=100, user={"id": USER})
    by_id = {ev["id"]: ev for ev in res["events"]}

    assert f"maintcmd:{cmd_id}" in by_id
    cmd_ev = by_id[f"maintcmd:{cmd_id}"]
    assert cmd_ev["kind"] == "machine_maintenance"
    assert cmd_ev["severity"] == "warning"
    assert cmd_ev["active"] is False
    assert "Ali Tech" in cmd_ev["detail"]

    assert f"maintlog:{log_id}" in by_id
    log_ev = by_id[f"maintlog:{log_id}"]
    assert log_ev["kind"] == "machine_maintenance_logged"
    assert log_ev["severity"] == "positive"
    assert log_ev["reference_code"] == "MNT-998877"
    assert "Ali Tech" in log_ev["detail"]
    assert "·" not in log_ev["detail"]

    assert f"lpgmaint:{lpg_sess_id}" in by_id
    assert f"lpgmaint:{lpg_sess_id}:completed" not in by_id
    lpg_ev = by_id[f"lpgmaint:{lpg_sess_id}"]
    assert lpg_ev["kind"] == "lpg_maintenance"
    assert lpg_ev["severity"] == "warning"
    assert lpg_ev["title"] == "LPG set to maintenance"
    assert lpg_ev["active"] is False
    assert "Owner Admin" in lpg_ev["detail"]


def test_maintenance_due_emits_single_deterministic_notification_and_rolls_overdue(monkeypatch):
    from zoneinfo import ZoneInfo

    now = datetime.now(timezone.utc)
    today_myt = now.astimezone(ZoneInfo("Asia/Kuala_Lumpur")).date()
    today_iso = today_myt.isoformat()
    yesterday_iso = (today_myt - timedelta(days=1)).isoformat()
    persisted = []
    monkeypatch.setattr(
        notifications,
        "persist_rolled_schedules",
        lambda org_id, branch_id, entries: persisted.append((org_id, branch_id, entries)),
    )

    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [
            {
                "id": BRANCH_A,
                "name": "MSU Shah Alam",
                "maintenance_schedules": [
                    {
                        "id": "sched-due",
                        "start_date": today_iso,
                        "next_due_date": today_iso,
                        "interval_days": 14,
                        "machine_source_ids": ["washer-01"],
                    },
                    {
                        "id": "sched-overdue",
                        "start_date": yesterday_iso,
                        "next_due_date": yesterday_iso,
                        "interval_days": 21,
                        "machine_source_ids": ["washer-02"],
                    },
                ],
            }
        ],
        [
            {
                "id": DEV_M1,
                "branch_id": BRANCH_A,
                "source_id": "washer-01",
                "device_type": "washer",
                "source_kind": "simulated",
                "label": "Washer 01",
                "status": "active",
                "cloud_seen_at": now,
                "gateway_seen_at": now,
                "state_payload": {"state": "IDLE"},
            }
        ],
        [],
        [],
        [],
        [],
        [],
    ]
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(
        notifications,
        "_membership",
        lambda _conn, _uid: _member("machine_maintenance", "active"),
    )

    res = notifications.get_notifications(
        category="machine", branch_id=None, limit=100, user={"id": USER}
    )
    due_events = [ev for ev in res["events"] if ev["kind"] == "machine_maintenance_due"]
    assert len(due_events) == 1
    assert due_events[0]["id"] == f"maint-due:{BRANCH_A}:sched-due:washer-01:{today_iso}"
    assert due_events[0]["title"] == "Maintenance Due for Washer 01"
    assert due_events[0]["severity"] == "warning"
    assert len(persisted) == 1
    rolled_by_id = {e["id"]: e for e in persisted[0][2]}
    assert rolled_by_id["sched-overdue"]["next_due_date"] == (
        today_myt - timedelta(days=1) + timedelta(days=21)
    ).isoformat()


def test_notifications_read_state_persisted_and_low_lpg_warning_emitted(monkeypatch):
    now = datetime.now(timezone.utc)
    recent = now - timedelta(seconds=10)
    saved_iso = (now - timedelta(minutes=2)).isoformat().replace("+00:00", "Z")
    low_event_id = f"live:{BRANCH_A}:lpg:lpg-node-01:low"

    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        {
            "last_read_at": datetime.fromisoformat(saved_iso.replace("Z", "+00:00")),
            "read_event_markers": {low_event_id: "warning"},
        },
        {
            "last_read_at": now,
            "read_event_markers": {low_event_id: "warning"},
        },
    ]
    conn.execute.return_value.fetchall.side_effect = [
        [{"id": BRANCH_A, "name": "MSU Shah Alam"}],
        [],
        [
            {
                "id": DEV_L1,
                "branch_id": BRANCH_A,
                "source_id": "lpg-node-01",
                "source_kind": "physical",
                "label": "Main LPG Bank",
                "capacity_kg": 14.0,
                "status": "active",
                "record_id": REC_1,
                "gateway_receipt_at": recent,
                "source_recorded_at": recent,
                "cloud_received_at": recent,
                "payload": {"lpg_percent": 11.4},
                "quality": {"source_time_quality": "device_reported", "weight_valid": True},
                "active_incident_id": None,
            }
        ],
        [],
        [],
    ]
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(notifications, "_membership", lambda _conn, _uid: _member("lpg_maintenance", "active"))

    res = notifications.get_notifications(category="lpg", branch_id=None, limit=100, user={"id": USER})
    assert res["last_read_at"] == saved_iso
    assert res["read_event_markers"] == {low_event_id: "warning"}
    low_events = [ev for ev in res["events"] if ev["kind"] == "lpg_low"]
    assert len(low_events) == 1
    assert low_events[0]["id"] == low_event_id
    assert low_events[0]["severity"] == "warning"

    main.app.dependency_overrides[notifications._user] = lambda: {"id": USER}
    try:
        client = TestClient(main.app)
        mark_resp = client.post(
            "/notifications/read",
            json={
                "last_read_at": now.isoformat(),
                "read_event_markers": {low_event_id: "warning", "": "ignored"},
            },
        )
        assert mark_resp.status_code == 200
        body = mark_resp.json()
        assert body["ok"] is True
        assert body["read_event_markers"] == {low_event_id: "warning"}
        assert "insert into public.user_notification_states" in conn.execute.call_args_list[-1].args[0]
    finally:
        main.app.dependency_overrides.clear()


def test_remote_test_run_wording_and_customer_report_events(monkeypatch):
    now = datetime.now(timezone.utc)
    recent = now - timedelta(seconds=6)
    report_id = UUID("12121212-1212-1212-1212-121212121212")

    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [{"id": BRANCH_A, "name": "MSU Shah Alam"}],
        [
            {
                "id": DEV_M1,
                "branch_id": BRANCH_A,
                "source_id": "washer-01",
                "device_type": "washer",
                "source_kind": "simulated",
                "label": "Single washer 1",
                "status": "active",
                "cloud_seen_at": recent,
                "gateway_seen_at": recent,
                "last_start_actor_id": USER,
                "last_start_at": recent,
                "last_cycle_finished_at": now - timedelta(minutes=20),
                "state_payload": {
                    "state": "RUNNING",
                    "settings": {"program_id": "standard"},
                    "programs": {"standard": {"name": "Standard"}},
                },
            }
        ],
        [
            {
                "cycle_id": CYCLE_1,
                "branch_id": BRANCH_A,
                "source_id": "washer-01",
                "label": "Single washer 1",
                "program_id": "standard",
                "running_seconds": 120,
                "outcome": "completed",
                "started_at": now - timedelta(minutes=25),
                "finished_at": now - timedelta(minutes=20),
                "is_test_run": True,
            }
        ],
        [],
        [
            {
                "id": report_id,
                "reference_code": "RPT-12121212",
                "branch_id": BRANCH_A,
                "source_id": "washer-01",
                "asset_name": "Single washer 1",
                "category": "machine_stopped",
                "status": "received",
                "created_at": recent,
            }
        ],
        [],
        [],
        [],
        [],
    ]
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(notifications, "_membership", lambda _conn, _uid: _member("owner", "active"))

    res = notifications.get_notifications(category="all", branch_id=None, limit=100, user={"id": USER})

    assert res["devices"][0]["is_test_run"] is True
    by_id = {ev["id"]: ev for ev in res["events"]}

    running_ev = by_id[f"live:{BRANCH_A}:machine:washer-01:running"]
    assert running_ev["title"] == "Test run started"
    assert running_ev["detail"] == "Test run with Single washer 1 started Standard"
    assert running_ev["is_test_run"] is True

    cycle_ev = by_id[f"cycle:{BRANCH_A}:{CYCLE_1}:completed"]
    assert cycle_ev["title"] == "Test run completed"
    assert cycle_ev["detail"] == "Test run with Single washer 1 finished Standard (120 s)"
    assert cycle_ev["is_test_run"] is True

    report_ev = by_id[f"report:{report_id}"]
    assert report_ev["kind"] == "customer_report"
    assert report_ev["href"] == f"/branches/{BRANCH_A}/customer-reports"
    assert report_ev["reference_code"] == "RPT-12121212"
    assert "Single washer 1" in report_ev["detail"]


def test_notifications_use_configured_weight_and_ppm_thresholds(monkeypatch):
    now = datetime.now(timezone.utc)
    recent = now - timedelta(seconds=6)
    branch_alerts = {
        "gas_warn_ppm": 50.0,
        "gas_crit_ppm": 150.0,
        "low_lpg_warn_kg": 4.0,
        "low_lpg_crit_kg": 1.2,
    }
    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [{"id": BRANCH_A, "name": "MSU Shah Alam"}],
        [],
        [
            {
                "id": DEV_L1,
                "branch_id": BRANCH_A,
                "source_id": "lpg-node-01",
                "source_kind": "physical",
                "label": "Main LPG Bank",
                "capacity_kg": 14.0,
                "status": "active",
                "record_id": REC_1,
                "gateway_receipt_at": recent,
                "source_recorded_at": recent,
                "cloud_received_at": recent,
                "payload": {"lpg_percent": 25.0, "lpg_weight_kg": 3.5, "estimated_ppm": 60.0},
                "quality": {
                    "source_time_quality": "device_reported",
                    "weight_valid": True,
                    "ppm_calibrated": True,
                    "gas_condition": "normal",
                },
                "branch_lpg_alert_settings": branch_alerts,
                "active_incident_id": None,
            },
            {
                "id": UUID("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee"),
                "branch_id": BRANCH_A,
                "source_id": "lpg-node-02",
                "source_kind": "physical",
                "label": "Reserve Tank 2",
                "capacity_kg": 50.0,
                "status": "active",
                "record_id": UUID("99999999-9999-9999-9999-999999999998"),
                "gateway_receipt_at": recent,
                "source_recorded_at": recent,
                "cloud_received_at": recent,
                "payload": {"lpg_percent": 75.0, "lpg_weight_kg": 1.0, "estimated_ppm": 180.0},
                "quality": {
                    "source_time_quality": "device_reported",
                    "weight_valid": True,
                    "ppm_calibrated": True,
                    "gas_condition": "normal",
                },
                "branch_lpg_alert_settings": branch_alerts,
                "active_incident_id": None,
            },
        ],
        [],
        [],
    ]
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(notifications, "_membership", lambda _conn, _uid: _member("owner", "active"))

    res = notifications.get_notifications(category="lpg", branch_id=None, limit=100, user={"id": USER})
    by_source_kind = {(ev["source_id"], ev["kind"]): ev for ev in res["events"]}
    assert ("lpg-node-01", "lpg_low") in by_source_kind
    assert "3.50 kg remaining" in by_source_kind[("lpg-node-01", "lpg_low")]["detail"]
    assert ("lpg-node-01", "lpg_gas_warning") in by_source_kind
    assert "60 ppm" in by_source_kind[("lpg-node-01", "lpg_gas_warning")]["detail"]
    assert ("lpg-node-02", "lpg_critical") in by_source_kind
    assert ("lpg-node-02", "lpg_gas_critical") in by_source_kind


def test_notifications_emit_scale_fault_without_false_low_fuel(monkeypatch):
    now = datetime.now(timezone.utc)
    recent = now - timedelta(seconds=5)
    conn = MagicMock()
    conn.execute.return_value.fetchall.side_effect = [
        [{"id": BRANCH_A, "name": "MSU Shah Alam"}],
        [],
        [
            {
                "id": DEV_L1,
                "branch_id": BRANCH_A,
                "source_id": "lpg-node-01",
                "source_kind": "physical",
                "label": "Main LPG Bank",
                "capacity_kg": 14.0,
                "status": "active",
                "record_id": REC_1,
                "gateway_receipt_at": recent,
                "source_recorded_at": recent,
                "cloud_received_at": recent,
                "payload": {"gross_weight_kg": -0.65, "lpg_weight_kg": 0.0, "lpg_percent": 0.0},
                "quality": {
                    "source_time_quality": "device_reported",
                    "weight_valid": True,
                    "ppm_calibrated": True,
                    "gas_condition": "normal",
                },
                "branch_lpg_alert_settings": None,
                "active_incident_id": None,
            }
        ],
        [],
        [],
    ]
    monkeypatch.setattr(notifications, "_database", _mock_db(conn))
    monkeypatch.setattr(notifications, "_membership", lambda _conn, _uid: _member("owner", "active"))

    res = notifications.get_notifications(category="lpg", branch_id=None, limit=100, user={"id": USER})
    assert res["devices"][0]["weight_valid"] is False
    kinds = {ev["kind"]: ev for ev in res["events"]}
    assert "lpg_scale_fault" in kinds
    assert kinds["lpg_scale_fault"]["title"] == "LPG scale fault"
    assert kinds["lpg_scale_fault"]["severity"] == "warning"
    assert kinds["lpg_scale_fault"].get("incident_id") is None
    assert "lpg_critical" not in kinds
    assert "lpg_low" not in kinds
