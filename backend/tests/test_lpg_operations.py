"""Focused unit and boundary tests for cloud LPG & Safety node telemetry."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock
from uuid import UUID

import pytest
from fastapi import HTTPException

import lpg_operations as lpg

USER = UUID("11111111-1111-1111-1111-111111111111")
ORG = UUID("33333333-3333-3333-3333-333333333333")
BRANCH = UUID("44444444-4444-4444-4444-444444444444")
DEVICE = UUID("88888888-8888-8888-8888-888888888888")
REC = UUID("99999999-9999-9999-9999-999999999999")


def _member(role="owner", state="active"):
    return {
        "organization_id": ORG,
        "state": state,
        "role": role,
        "active": True,
        "organization_state": "active",
    }


def _mock_db(conn):
    @contextmanager
    def db(**_kwargs):
        yield conn

    return db


def test_get_branch_lpg_safety_role_and_assignment_boundaries(monkeypatch):
    conn_machine = MagicMock()
    conn_machine.execute.return_value.fetchone.return_value = _member("machine_maintenance", "active")
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_machine))
    with pytest.raises(HTTPException) as exc_machine:
        lpg.get_branch_lpg_safety(BRANCH, {"id": USER})
    assert exc_machine.value.status_code == 403
    assert "Machine maintenance specialists cannot access LPG fuel and safety" in exc_machine.value.detail

    conn_unassigned = MagicMock()
    conn_unassigned.execute.return_value.fetchone.side_effect = [
        _member("lpg_maintenance", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        None,
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_unassigned))
    with pytest.raises(HTTPException) as exc_unassigned:
        lpg.get_branch_lpg_safety(BRANCH, {"id": USER})
    assert exc_unassigned.value.status_code == 403

    conn_assigned = MagicMock()
    conn_assigned.execute.return_value.fetchone.side_effect = [
        _member("lpg_maintenance", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
    ]
    conn_assigned.execute.return_value.fetchall.return_value = []
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_assigned))
    res = lpg.get_branch_lpg_safety(BRANCH, {"id": USER})
    assert res["devices"] == []
    assert res["summary"]["total_nodes"] == 0


def test_project_safety_observation_quality_bounds_and_freshness():
    now = datetime(2026, 11, 15, 6, 0, 0, tzinfo=timezone.utc)

    stale_obs = lpg._project_safety_observation(
        {
            "id": DEVICE,
            "source_id": "esp32-lpg-01",
            "source_kind": "physical",
            "record_id": REC,
            "gateway_receipt_at": now - timedelta(seconds=45),
            "source_recorded_at": None,
            "cloud_received_at": now - timedelta(seconds=40),
            "payload": {
                "lpg_percent": 120.0,  # out of range -> null
                "gross_weight_kg": 18.0,
                "lpg_weight_kg": 3.0,
                "temperature": 99.0,
                "humidity": -5.0,  # out of range -> null
                "mq6_raw_adc": True,  # bool rejected -> null
                "voltage": 0.55,
            },
            "quality": {
                "source_time_quality": "gateway_receipt_only",
                "weight_valid": False,
                "temperature_valid": False,
                "humidity_valid": True,
            },
        },
        now,
    )
    assert stale_obs["freshness"] == "stale"
    assert stale_obs["values"]["lpg_percent"] is None
    assert stale_obs["values"]["gross_weight_kg"] is None
    assert stale_obs["values"]["lpg_weight_kg"] is None
    assert stale_obs["values"]["temperature"] is None
    assert stale_obs["values"]["humidity"] is None
    assert stale_obs["values"]["mq6_raw_adc"] is None
    assert stale_obs["values"]["voltage"] == 0.55

    offline_obs = lpg._project_safety_observation(
        {
            "source_id": "esp32-lpg-01",
            "source_kind": "physical",
            "record_id": REC,
            "gateway_receipt_at": now - timedelta(seconds=120),
            "source_recorded_at": None,
            "cloud_received_at": now - timedelta(seconds=110),
            "payload": {"lpg_percent": 50.0},
            "quality": {},
        },
        now,
    )
    assert offline_obs["freshness"] == "offline"


def test_get_branch_lpg_safety_projects_gas_interpretation_and_maintenance(monkeypatch):
    now = datetime.now(timezone.utc)
    sample_time = now - timedelta(seconds=5)
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        _member("owner", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
    ]
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": DEVICE,
            "source_id": "esp32-lpg-01",
            "source_kind": "physical",
            "label": "Main Tank Scale",
            "capacity_kg": 14.0,
            "status": "active",
            "record_id": REC,
            "gateway_receipt_at": sample_time + timedelta(seconds=1),
            "source_recorded_at": sample_time,
            "cloud_received_at": sample_time + timedelta(seconds=2),
            "payload": {
                "lpg_percent": 64.0,
                "gross_weight_kg": 22.96,
                "lpg_weight_kg": 8.96,
                "estimated_ppm": 540.0,
                "temperature": 29.8,
                "humidity": 62.0,
            },
            "quality": {
                "source_time_quality": "device_reported",
                "ppm_calibrated": True,
                "gas_condition": "warning",
                "maintenance_mode": True,
            },
        }
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn))

    res = lpg.get_branch_lpg_safety(BRANCH, {"id": USER})
    dev = res["devices"][0]
    assert dev["maintenance_mode"] is True
    assert dev["gas_interpretation"] == {
        "ppm_calibrated": True,
        "gas_condition": "warning",
        "estimated_ppm": 540.0,
    }
    assert dev["observation"]["values"]["estimated_ppm"] == 540.0

from pydantic import ValidationError


GW = UUID("55555555-5555-5555-5555-555555555555")
REQ_1 = UUID("66666666-6666-6666-6666-666666666666")
SESS_1 = UUID("77777777-7777-7777-7777-777777777777")


def test_lpg_maintenance_status_and_stability_evaluation(monkeypatch):
    now = datetime.now(timezone.utc)
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        _member("lpg_maintenance", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        {
            "id": DEVICE,
            "gateway_id": GW,
            "source_id": "lpg-01",
            "label": "Tank 01",
            "capacity_kg": 14.0,
            "status": "active",
            "gateway_status": "active",
        },
        {"cylinder_tare_kg": 16.5, "cfg_rated_capacity_kg": 14.0, "stability_tolerance_kg": 0.25},
        {"id": SESS_1, "started_by_label": "Aziz", "service_note": "Swap", "started_at": now - timedelta(seconds=20)},
    ]
    conn.execute.return_value.fetchall.return_value = [
        {"gateway_receipt_at": now - timedelta(seconds=2), "source_recorded_at": now - timedelta(seconds=3), "payload": {"gross_weight_kg": 30.52}, "quality": {"source_time_quality": "device_reported", "weight_valid": True}},
        {"gateway_receipt_at": now - timedelta(seconds=6), "source_recorded_at": now - timedelta(seconds=7), "payload": {"gross_weight_kg": 30.49}, "quality": {"source_time_quality": "device_reported", "weight_valid": True}},
        {"gateway_receipt_at": now - timedelta(seconds=10), "source_recorded_at": now - timedelta(seconds=11), "payload": {"gross_weight_kg": 30.55}, "quality": {"source_time_quality": "device_reported", "weight_valid": True}},
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn))

    res = lpg.get_lpg_maintenance_status(BRANCH, "lpg-01", {"id": USER})
    assert res["maintenance_mode"] is True
    assert res["session"]["started_by"] == "Aziz"
    assert res["stability"]["stable"] is True
    assert res["stability"]["sample_count"] == 3
    assert res["stability"]["spread_kg"] == 0.06
    assert res["lpg_config"]["cylinder_tare_kg"] == 16.5


def test_lpg_tank_swap_start_idempotency_and_conflicts(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        _member("branch_manager", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        {"id": DEVICE, "gateway_id": GW, "source_id": "lpg-01", "label": "Tank 01", "capacity_kg": 14.0, "status": "active", "gateway_status": "active"},
        {"full_name": "Nora Ali"},
        None,  # no existing command
        None,  # no active session
        None,  # no existing idempotent cmd inside _enqueue
        None,  # no pending command
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn))
    body = lpg.LpgStartSwapRequest(request_id=REQ_1, service_note="Empty cylinder swap")
    queued = lpg.start_lpg_tank_swap(BRANCH, "lpg-01", body, {"id": USER})
    assert queued["command_id"] == str(REQ_1)
    assert queued["status"] == "queued"

    # Repeat same request_id returns existing state idempotently
    conn_retry = MagicMock()
    conn_retry.execute.return_value.fetchone.side_effect = [
        _member("branch_manager", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        {"id": DEVICE, "gateway_id": GW, "source_id": "lpg-01", "label": "Tank 01", "capacity_kg": 14.0, "status": "active", "gateway_status": "active"},
        {"full_name": "Nora Ali"},
        {"id": REQ_1},
        {"action": "start_tank_swap", "arguments": {"started_by": "Nora Ali", "service_note": "Empty cylinder swap"}, "status": "succeeded", "actor_user_id": USER, "device_id": DEVICE, "reason": None, "result_payload": {}},
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_retry))
    retried = lpg.start_lpg_tank_swap(BRANCH, "lpg-01", body, {"id": USER})
    assert retried["status"] == "succeeded"

    # Active session already present blocks new start
    conn_conflict = MagicMock()
    conn_conflict.execute.return_value.fetchone.side_effect = [
        _member("owner", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"id": DEVICE, "gateway_id": GW, "source_id": "lpg-01", "label": "Tank 01", "capacity_kg": 14.0, "status": "active", "gateway_status": "active"},
        {"full_name": "Owner"},
        None,
        {"id": SESS_1},
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_conflict))
    with pytest.raises(HTTPException) as exc:
        lpg.start_lpg_tank_swap(BRANCH, "lpg-01", body, {"id": USER})
    assert exc.value.status_code == 409


def test_lpg_complete_and_gas_baseline_validation_and_gateway_commit(monkeypatch):
    with pytest.raises(ValidationError):
        lpg.LpgCompleteSwapRequest(request_id=REQ_1, tare_kg=0.1)
    with pytest.raises(ValidationError):
        lpg.LpgGasBaselineRequest(request_id=REQ_1, gas_warn_ppm=100.0, gas_crit_ppm=80.0)

    # Machine maintenance forbidden on gas baseline
    conn_forbidden = MagicMock()
    conn_forbidden.execute.return_value.fetchone.return_value = _member("machine_maintenance", "active")
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_forbidden))
    with pytest.raises(HTTPException) as exc_role:
        lpg.calibrate_lpg_gas_baseline(BRANCH, "lpg-01", lpg.LpgGasBaselineRequest(request_id=REQ_1), {"id": USER})
    assert exc_role.value.status_code == 403

    # Gateway commits complete_tank_swap result into cloud tables
    conn_gw = MagicMock()
    conn_gw.execute.return_value.fetchone.return_value = {
        "id": REQ_1,
        "device_id": DEVICE,
        "gateway_id": GW,
        "branch_id": BRANCH,
        "organization_id": ORG,
        "action": "complete_tank_swap",
        "arguments": {"completed_by": "Aziz", "tare_kg": 16.8, "rated_capacity_kg": 50.0},
        "status": "dispatched",
        "actor_user_id": USER,
        "actor_label": "Aziz",
        "source_id": "lpg-01",
        "label": "Tank 01",
    }
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_gw))
    ack = lpg.report_edge_lpg_command_result(
        lpg.EdgeLpgCommandResult(
            command_id=REQ_1,
            status="succeeded",
            result_payload={
                "tare_kg": 16.8,
                "rated_capacity_kg": 50.0,
                "verified_samples": [{"gross_weight_kg": 66.8, "sample_at": "2026-11-16T01:00:00Z"}],
            },
        ),
        gateway={"id": GW, "status": "active", "organization_id": ORG, "branch_id": BRANCH},
    )
    assert ack == {"accepted": True}
    sql_log = "\n".join(call.args[0] for call in conn_gw.execute.call_args_list)
    assert "update public.lpg_maintenance_sessions" in sql_log
    assert "insert into public.lpg_node_config" in sql_log
    assert "update public.devices set capacity_kg=%s" in sql_log


def test_sync_edge_lpg_state_reconciles_gateway_sessions(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = [{"id": DEVICE, "source_id": "lpg-01"}]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn))

    res = lpg.sync_edge_lpg_state(
        lpg.EdgeLpgStateSyncRequest(
            configs=[
                lpg.EdgeLpgNodeConfigSync(
                    source_id="lpg-01",
                    cylinder_tare_kg=16.5,
                    rated_capacity_kg=50.0,
                    mq6_ro_kohm=9.42,
                    mq6_baseline_v=0.45,
                )
            ],
            sessions=[
                lpg.EdgeLpgSessionSync(
                    session_id=SESS_1,
                    source_id="lpg-01",
                    status="active",
                    started_by="Local staff",
                    service_note="On-site swap",
                    started_at=datetime.now(timezone.utc),
                )
            ],
            active_source_ids=["lpg-01"],
        ),
        gateway={"id": GW, "status": "active", "organization_id": ORG, "branch_id": BRANCH},
    )
    assert res == {"accepted": True}
    sql_log = "\n".join(call.args[0] for call in conn.execute.call_args_list)
    assert "insert into public.lpg_node_config" in sql_log
    assert "insert into public.lpg_maintenance_sessions" in sql_log


def test_set_lpg_tare_weight_requires_maintenance_and_reconciles_result(monkeypatch):
    # Rejects when maintenance mode is not active
    conn_blocked = MagicMock()
    conn_blocked.execute.return_value.fetchone.side_effect = [
        _member("lpg_maintenance", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        {"id": DEVICE, "gateway_id": GW, "source_id": "lpg-01", "label": "Tank 01", "capacity_kg": 14.0, "status": "active", "gateway_status": "active"},
        {"full_name": "Farah"},
        None,  # no existing command
        None,  # no active session
        None,  # no maintenance lpg_latest
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_blocked))
    with pytest.raises(HTTPException) as exc:
        lpg.set_lpg_tare_weight(
            BRANCH,
            "lpg-01",
            lpg.LpgTareWeightRequest(request_id=REQ_1, tare_kg=0.0, rated_capacity_kg=5.0),
            {"id": USER},
        )
    assert exc.value.status_code == 409

    # Enqueues set_tare_weight when active session exists
    conn_ok = MagicMock()
    conn_ok.execute.return_value.fetchone.side_effect = [
        _member("owner", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"id": DEVICE, "gateway_id": GW, "source_id": "lpg-01", "label": "Tank 01", "capacity_kg": 14.0, "status": "active", "gateway_status": "active"},
        {"full_name": "Owner"},
        None,  # no existing command
        {"id": SESS_1},  # active maintenance session
        None,  # _enqueue existing check
        None,  # _enqueue pending check
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_ok))
    queued = lpg.set_lpg_tare_weight(
        BRANCH,
        "lpg-01",
        lpg.LpgTareWeightRequest(request_id=REQ_1, tare_kg=15.2, rated_capacity_kg=14.0),
        {"id": USER},
    )
    assert queued["command_id"] == str(REQ_1)
    assert queued["status"] == "queued"

    # Gateway result updates lpg_node_config and never auto-creates maintenance logs
    conn_res = MagicMock()
    conn_res.execute.return_value.fetchone.side_effect = [
        {
            "id": REQ_1,
            "device_id": DEVICE,
            "gateway_id": GW,
            "branch_id": BRANCH,
            "organization_id": ORG,
            "action": "complete_tank_swap",
            "arguments": {"completed_by": "Farah", "tare_kg": 15.2, "rated_capacity_kg": 14.0},
            "status": "dispatched",
            "actor_user_id": USER,
            "actor_label": "Farah",
            "source_id": "lpg-01",
            "label": "Tank 01",
        },
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_res))
    ack = lpg.report_edge_lpg_command_result(
        lpg.EdgeLpgCommandResult(
            command_id=REQ_1,
            status="succeeded",
            result_payload={"tare_kg": 15.2, "rated_capacity_kg": 14.0},
        ),
        gateway={"id": GW, "status": "active", "organization_id": ORG, "branch_id": BRANCH},
    )
    assert ack == {"accepted": True}
    sql_log = "\n".join(call.args[0].lower() for call in conn_res.execute.call_args_list)
    assert "insert into public.machine_maintenance_logs" not in sql_log


def test_zero_empty_scale_requires_maintenance_and_enqueues(monkeypatch):
    conn_blocked = MagicMock()
    conn_blocked.execute.return_value.fetchone.side_effect = [
        _member("owner", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"id": DEVICE, "gateway_id": GW, "source_id": "lpg-01", "label": "Tank 01", "capacity_kg": 14.0, "status": "active", "gateway_status": "active"},
        {"full_name": "Owner"},
        None,  # no existing command
        None,  # no active session
        None,  # no maintenance telemetry
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_blocked))
    with pytest.raises(HTTPException) as exc:
        lpg.zero_lpg_empty_scale(
            BRANCH,
            "lpg-01",
            lpg.LpgZeroEmptyScaleRequest(request_id=REQ_1),
            {"id": USER},
        )
    assert exc.value.status_code == 409

    conn_ok = MagicMock()
    conn_ok.execute.return_value.fetchone.side_effect = [
        _member("owner", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"id": DEVICE, "gateway_id": GW, "source_id": "lpg-01", "label": "Tank 01", "capacity_kg": 14.0, "status": "active", "gateway_status": "active"},
        {"full_name": "Aliff"},
        None,
        {"id": SESS_1},
        None,
        None,
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_ok))
    queued = lpg.zero_lpg_empty_scale(
        BRANCH,
        "lpg-01",
        lpg.LpgZeroEmptyScaleRequest(request_id=REQ_1),
        {"id": USER},
    )
    assert queued["command_id"] == str(REQ_1)
    assert queued["status"] == "queued"

    conn_res = MagicMock()
    conn_res.execute.return_value.fetchone.side_effect = [
        {
            "id": REQ_1,
            "device_id": DEVICE,
            "gateway_id": GW,
            "branch_id": BRANCH,
            "organization_id": ORG,
            "action": "zero_empty_scale",
            "arguments": {"updated_by": "Aliff"},
            "status": "dispatched",
            "actor_user_id": USER,
            "actor_label": "Aliff",
            "source_id": "lpg-01",
            "label": "Tank 01",
        },
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_res))
    ack = lpg.report_edge_lpg_command_result(
        lpg.EdgeLpgCommandResult(
            command_id=REQ_1,
            status="succeeded",
            result_payload={"scale_offset": -255100, "gross_weight_kg": 0.0},
        ),
        gateway={"id": GW, "status": "active", "organization_id": ORG, "branch_id": BRANCH},
    )
    assert ack == {"accepted": True}


def test_latest_sql_migrations_permit_all_runtime_lpg_actions_and_log_kinds():
    from pathlib import Path
    import re
    from typing import get_args
    import maintenance_logs

    migrations_dir = Path(__file__).resolve().parents[1] / "migrations"
    sql_files = sorted(migrations_dir.glob("*.sql"))

    latest_lpg_cmd_check = ""
    latest_log_kind_check = ""
    for path in sql_files:
        text = path.read_text(encoding="utf-8")
        cmd_matches = re.findall(
            r"add\s+constraint\s+lpg_commands_action_check\s+check\s*\(\s*action\s+in\s*\(([^)]+)\)\s*\)",
            text,
            flags=re.IGNORECASE | re.DOTALL,
        )
        if cmd_matches:
            latest_lpg_cmd_check = cmd_matches[-1]
        kind_matches = re.findall(
            r"add\s+constraint\s+machine_maintenance_logs_log_kind_check\s+check\s*\(\s*log_kind\s+in\s*\(([^)]+)\)\s*\)",
            text,
            flags=re.IGNORECASE | re.DOTALL,
        )
        if kind_matches:
            latest_log_kind_check = kind_matches[-1]

    allowed_cmd_actions = set(re.findall(r"'([^']+)'", latest_lpg_cmd_check))
    expected_cmd_actions = {
        "start_tank_swap",
        "complete_tank_swap",
        "calibrate_gas_baseline",
        "set_tare_weight",
        "zero_empty_scale",
        "start_maintenance",
        "complete_maintenance",
    }
    assert expected_cmd_actions.issubset(allowed_cmd_actions)

    allowed_log_kinds = set(re.findall(r"'([^']+)'", latest_log_kind_check))
    expected_log_kinds = set(get_args(maintenance_logs.MaintenanceLogCreateRequest.model_fields["log_kind"].annotation))
    assert expected_log_kinds.issubset(allowed_log_kinds)


def test_lpg_device_statistics_role_guards_and_aggregation(monkeypatch):
    # Role guard: machine_maintenance denied
    conn_denied = MagicMock()
    conn_denied.execute.return_value.fetchone.return_value = _member("machine_maintenance", "active")
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_denied))
    with pytest.raises(HTTPException) as denied_exc:
        lpg.get_lpg_device_statistics(BRANCH, "lpg-node-02", "day", {"id": USER})
    assert denied_exc.value.status_code == 403

    # Allowed specialist (lpg_maintenance) on arbitrary LPG node source_id
    from zoneinfo import ZoneInfo

    fixed_now = (
        datetime.now(ZoneInfo("Asia/Kuala_Lumpur"))
        .replace(hour=0, minute=10, second=0, microsecond=0)
        .astimezone(timezone.utc)
    )
    conn_ok = MagicMock()
    conn_ok.execute.return_value.fetchone.side_effect = [
        _member("lpg_maintenance", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        {"id": DEVICE, "gateway_id": UUID("77777777-7777-7777-7777-777777777777"), "source_id": "lpg-node-02", "label": "Reserve Tank", "capacity_kg": 14.0, "status": "active", "gateway_status": "active"},
    ]
    conn_ok.execute.return_value.fetchall.return_value = [
        {
            "gateway_receipt_at": fixed_now - timedelta(minutes=2),
            "source_recorded_at": None,
            "payload": {
                "estimated_ppm": 12.0,
                "lpg_weight_kg": 10.0,
                "lpg_percent": 71.4,
                "temperature": 29.0,
                "humidity": 65.0,
            },
            "quality": {
                "source_time_quality": "gateway_receipt_only",
                "ppm_calibrated": True,
                "gas_condition": "normal",
                "weight_valid": True,
                "temperature_valid": True,
                "humidity_valid": True,
            },
        },
        {
            "gateway_receipt_at": fixed_now - timedelta(minutes=2) + timedelta(seconds=20),
            "source_recorded_at": None,
            "payload": {
                "estimated_ppm": 16.0,
                "lpg_weight_kg": 99.0,  # Ignored when maintenance_mode=True
                "lpg_percent": 99.0,
                "temperature": 31.0,
                "humidity": 120.0,  # Invalid > 100
            },
            "quality": {
                "source_time_quality": "gateway_receipt_only",
                "ppm_calibrated": True,
                "gas_condition": "normal",
                "maintenance_mode": True,
                "temperature_valid": True,
                "humidity_valid": True,
            },
        },
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_ok))

    res = lpg.get_lpg_device_statistics(BRANCH, "lpg-node-02", "day", {"id": USER})
    assert res["source_id"] == "lpg-node-02"
    assert res["period"] == "day"
    assert res["granularity"] == "minute"
    assert res["summary"]["sample_count"] == 2
    assert len(res["series"]) == 1
    assert res["series"][0]["avg_gas_ppm"] == 14.0
    assert res["series"][0]["avg_lpg_weight_kg"] == 10.0
    assert res["series"][0]["avg_temperature"] == 30.0
    assert res["series"][0]["avg_humidity"] == 65.0

    # All-time daily bucketing with uncalibrated gas exclusion
    fixed_all_now = datetime(2026, 12, 4, 14, 0, tzinfo=timezone.utc)
    all_res = lpg.aggregate_lpg_device_statistics(
        source_id="lpg-node-02",
        period="all",
        now_utc=fixed_all_now,
        rows=[
            {
                "gateway_receipt_at": datetime(2026, 12, 2, 6, 0, tzinfo=timezone.utc),
                "source_recorded_at": None,
                "payload": {"estimated_ppm": 25.0, "lpg_weight_kg": 11.5, "temperature": 28.0, "humidity": 60.0},
                "quality": {"ppm_calibrated": False, "weight_valid": True, "temperature_valid": True, "humidity_valid": True},
            },
            {
                "gateway_receipt_at": fixed_all_now,
                "source_recorded_at": None,
                "payload": {"estimated_ppm": 18.0, "lpg_weight_kg": 10.5, "temperature": 29.0, "humidity": 70.0},
                "quality": {"ppm_calibrated": True, "gas_condition": "warning", "weight_valid": True, "temperature_valid": True, "humidity_valid": True},
            },
        ],
    )
    assert all_res["period"] == "all"
    assert all_res["granularity"] == "day"
    assert [pt["bucket"] for pt in all_res["series"]] == ["2026-12-02", "2026-12-03", "2026-12-04"]
    assert all_res["series"][0]["avg_gas_ppm"] is None
    assert all_res["series"][0]["avg_lpg_weight_kg"] == 11.5
    assert all_res["series"][1]["sample_count"] == 0
    assert all_res["series"][2]["avg_gas_ppm"] == 18.0

    biweek_res = lpg.aggregate_lpg_device_statistics(
        source_id="lpg-node-02",
        period="biweek",
        now_utc=fixed_all_now,
        rows=[
            {
                "gateway_receipt_at": fixed_all_now - timedelta(days=13),
                "source_recorded_at": None,
                "payload": {"estimated_ppm": 15.0, "lpg_weight_kg": 11.0, "temperature": 28.0, "humidity": 65.0},
                "quality": {"ppm_calibrated": True, "gas_condition": "normal", "weight_valid": True, "temperature_valid": True, "humidity_valid": True},
            },
        ],
    )
    assert biweek_res["period"] == "biweek"
    assert biweek_res["granularity"] == "day"
    assert len(biweek_res["series"]) == 14


def test_update_lpg_node_label_validates_bounds_and_permissions(monkeypatch):
    # Role enforcement: machine_maintenance cannot access LPG node rename
    conn_denied = MagicMock()
    conn_denied.execute.return_value.fetchone.return_value = _member("machine_maintenance", "active")
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_denied))
    with pytest.raises(HTTPException) as exc_role:
        lpg.update_lpg_node_label(BRANCH, "lpg-node-02", lpg.LpgLabelUpdate(label="Reserve Bank"), {"id": USER})
    assert exc_role.value.status_code == 403

    # Unassigned lpg_maintenance cannot rename another branch's LPG node
    conn_unassigned = MagicMock()
    conn_unassigned.execute.return_value.fetchone.side_effect = [
        _member("lpg_maintenance", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        None,
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_unassigned))
    with pytest.raises(HTTPException) as exc_unassigned:
        lpg.update_lpg_node_label(BRANCH, "lpg-node-02", lpg.LpgLabelUpdate(label="Reserve Bank"), {"id": USER})
    assert exc_unassigned.value.status_code == 403

    # Blank / whitespace-only label and invalid source_id rejected with 422
    with pytest.raises(HTTPException) as exc_blank:
        lpg.update_lpg_node_label(BRANCH, "lpg-node-02", lpg.LpgLabelUpdate(label="   \t "), {"id": USER})
    assert exc_blank.value.status_code == 422
    with pytest.raises(HTTPException) as exc_src:
        lpg.update_lpg_node_label(BRANCH, "bad/id", lpg.LpgLabelUpdate(label="Valid"), {"id": USER})
    assert exc_src.value.status_code == 422

    # Missing / non-LPG / retired node yields 404
    conn_missing = MagicMock()
    conn_missing.execute.return_value.fetchone.side_effect = [
        _member("owner", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        None,
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_missing))
    with pytest.raises(HTTPException) as exc_missing:
        lpg.update_lpg_node_label(BRANCH, "lpg-node-99", lpg.LpgLabelUpdate(label="Bank Z"), {"id": USER})
    assert exc_missing.value.status_code == 404

    # Happy path normalizes extra whitespace and returns updated source_id + label
    conn_ok = MagicMock()
    conn_ok.execute.return_value.fetchone.side_effect = [
        _member("lpg_maintenance", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        {"source_id": "lpg-node-02", "label": "Reserve Bank B"},
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_ok))
    updated = lpg.update_lpg_node_label(
        BRANCH,
        "lpg-node-02",
        lpg.LpgLabelUpdate(label="  Reserve   Bank   B "),
        {"id": USER},
    )
    assert updated == {"source_id": "lpg-node-02", "label": "Reserve Bank B"}
    update_params = conn_ok.execute.call_args_list[-1].args[1]
    assert update_params == ("Reserve Bank B", BRANCH, ORG, "lpg-node-02")


def test_lpg_device_statistics_merges_sql_bucket_aggregates():
    fixed_now = datetime(2026, 12, 4, 14, 0, tzinfo=timezone.utc)
    agg_res = lpg.aggregate_lpg_device_statistics(
        source_id="lpg-node-02",
        period="all",
        now_utc=fixed_now,
        rows=[
            {
                "bucket_at": datetime(2026, 12, 1, 16, 0, tzinfo=timezone.utc),  # 2026-12-02 MYT
                "latest_sample_at": datetime(2026, 12, 2, 6, 0, tzinfo=timezone.utc),
                "sample_count": 2,
                "sum_gas_ppm": None,
                "cnt_gas_ppm": 0,
                "peak_gas_ppm": None,
                "sum_lpg_weight_kg": 23.0,
                "cnt_lpg_weight_kg": 2,
                "sum_lpg_percent": 160.0,
                "cnt_lpg_percent": 2,
                "sum_temperature": 56.0,
                "cnt_temperature": 2,
                "sum_humidity": 120.0,
                "cnt_humidity": 2,
                "latest_gas_ppm": None,
                "latest_lpg_weight_kg": 11.5,
                "latest_lpg_percent": 80.0,
                "latest_temperature": 28.0,
                "latest_humidity": 60.0,
            },
            {
                "bucket_at": datetime(2026, 12, 3, 16, 0, tzinfo=timezone.utc),  # 2026-12-04 MYT
                "latest_sample_at": fixed_now,
                "sample_count": 1,
                "sum_gas_ppm": 18.0,
                "cnt_gas_ppm": 1,
                "peak_gas_ppm": 18.0,
                "sum_lpg_weight_kg": 10.5,
                "cnt_lpg_weight_kg": 1,
                "sum_lpg_percent": 75.0,
                "cnt_lpg_percent": 1,
                "sum_temperature": 29.0,
                "cnt_temperature": 1,
                "sum_humidity": 70.0,
                "cnt_humidity": 1,
                "latest_gas_ppm": 18.0,
                "latest_lpg_weight_kg": 10.5,
                "latest_lpg_percent": 75.0,
                "latest_temperature": 29.0,
                "latest_humidity": 70.0,
            },
        ],
    )
    assert agg_res["summary"]["sample_count"] == 3
    assert agg_res["summary"]["avg_gas_ppm"] == 18.0
    assert agg_res["summary"]["peak_gas_ppm"] == 18.0
    assert agg_res["summary"]["latest_lpg_weight_kg"] == 10.5
    assert [pt["bucket"] for pt in agg_res["series"]] == ["2026-12-02", "2026-12-03", "2026-12-04"]


def test_lpg_maintenance_status_skips_history_query_when_presence_samples_exist(monkeypatch):
    now = datetime.now(timezone.utc)
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        _member("lpg_maintenance", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        {
            "id": DEVICE,
            "gateway_id": GW,
            "source_id": "lpg-01",
            "label": "Tank 01",
            "capacity_kg": 14.0,
            "status": "active",
            "gateway_status": "active",
            "latest_gateway_receipt_at": now - timedelta(seconds=2),
            "latest_payload": {"gross_weight_kg": 30.5},
            "latest_quality": {
                "recent_samples": [
                    {"gross_weight_kg": 30.50, "sample_at": (now - timedelta(seconds=2)).isoformat(), "weight_valid": True},
                    {"gross_weight_kg": 30.52, "sample_at": (now - timedelta(seconds=6)).isoformat(), "weight_valid": True},
                    {"gross_weight_kg": 30.48, "sample_at": (now - timedelta(seconds=10)).isoformat(), "weight_valid": True},
                ]
            },
        },
        {"cylinder_tare_kg": 16.5, "cfg_rated_capacity_kg": 14.0, "stability_tolerance_kg": 0.25},
        None,
    ]
    monkeypatch.setattr(lpg, "_database", _mock_db(conn))
    res = lpg.get_lpg_maintenance_status(BRANCH, "lpg-01", {"id": USER})
    assert res["stability"]["stable"] is True
    assert not any("telemetry_observations" in c.args[0] for c in conn.execute.call_args_list)


def test_update_lpg_alert_settings_validates_and_persists(monkeypatch):
    from pydantic import ValidationError

    # Basic threshold validation (no cylinder capacity cap)
    with pytest.raises(ValidationError):
        lpg.LpgAlertSettingsRequest(
            gas_warn_ppm=100.0,
            gas_crit_ppm=80.0,  # <= warn
            low_lpg_warn_kg=3.0,
            low_lpg_crit_kg=1.0,
        )
    with pytest.raises(ValidationError):
        lpg.LpgAlertSettingsRequest(
            gas_warn_ppm=25.0,
            gas_crit_ppm=80.0,
            low_lpg_warn_kg=2.0,
            low_lpg_crit_kg=2.5,  # >= warn
        )

    # Works for all permitted roles (e.g. lpg_maintenance) even with 0 devices registered
    conn_ok = MagicMock()
    conn_ok.execute.return_value.fetchone.side_effect = [
        _member("lpg_maintenance", "active"),
        {"id": BRANCH, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},  # branch assignment
        {"full_name": "Farah LPG"},
        {
            "lpg_alert_settings": {
                "gas_warn_ppm": 35.0,
                "gas_crit_ppm": 150.0,
                "low_lpg_warn_kg": 20.0,
                "low_lpg_crit_kg": 5.0,
                "updated_by": "Farah LPG",
                "updated_at": "2026-12-12T03:00:00Z",
            }
        },
    ]
    conn_ok.execute.return_value.fetchall.return_value = []
    monkeypatch.setattr(lpg, "_database", _mock_db(conn_ok))
    res = lpg.update_branch_lpg_alert_settings(
        BRANCH,
        lpg.LpgAlertSettingsRequest(
            gas_warn_ppm=35.0,
            gas_crit_ppm=150.0,
            low_lpg_warn_kg=20.0,
            low_lpg_crit_kg=5.0,
        ),
        {"id": USER},
    )
    assert res["branch_id"] == str(BRANCH)
    assert res["alert_settings"]["gas_warn_ppm"] == 35.0
    assert res["alert_settings"]["gas_crit_ppm"] == 150.0
    assert res["alert_settings"]["low_lpg_warn_kg"] == 20.0
    assert res["alert_settings"]["low_lpg_crit_kg"] == 5.0
    sql_log = "\n".join(c.args[0] for c in conn_ok.execute.call_args_list)
    assert "update public.branches" in sql_log
    assert "set lpg_alert_settings =" in sql_log


def test_edge_lpg_commands_returns_alert_settings_and_overview_uses_weight():
    gw_id = UUID("77777777-7777-7777-7777-777777777777")
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = []
    conn.execute.return_value.fetchone.return_value = {
        "lpg_alert_settings": {
            "gas_warn_ppm": 35.0,
            "gas_crit_ppm": 150.0,
            "low_lpg_warn_kg": 4.0,
            "low_lpg_crit_kg": 1.5,
        }
    }
    orig_db = lpg._database
    lpg._database = _mock_db(conn)
    try:
        res = lpg.poll_edge_lpg_commands({"id": gw_id, "branch_id": BRANCH, "status": "active"})
    finally:
        lpg._database = orig_db

    assert res["commands"] == []
    assert res["alert_settings"] == {
        "gas_warn_ppm": 35.0,
        "gas_crit_ppm": 150.0,
        "low_lpg_warn_kg": 4.0,
        "low_lpg_crit_kg": 1.5,
    }

    # Weight threshold triggers WARNING even if lpg_percent >= 15%
    summary = lpg.summarize_branch_lpg_overview(
        [
            {
                "observation": {
                    "freshness": "fresh",
                    "values": {"lpg_percent": 25.0, "lpg_weight_kg": 3.5},
                },
                "lpg_config": {"low_lpg_warn_kg": 4.0, "low_lpg_crit_kg": 1.5},
            }
        ]
    )
    assert summary["manifold_status"] == "WARNING"
    assert summary["status"] == "Low Gas Warning"

    # Weight threshold triggers CRITICAL even if lpg_percent >= 5%
    summary_crit = lpg.summarize_branch_lpg_overview(
        [
            {
                "observation": {
                    "freshness": "fresh",
                    "values": {"lpg_percent": 9.0, "lpg_weight_kg": 1.2},
                },
                "lpg_config": {"low_lpg_warn_kg": 4.0, "low_lpg_crit_kg": 1.5},
            }
        ]
    )
    assert summary_crit["manifold_status"] == "CRITICAL"
    assert summary_crit["status"] == "Critical Depletion"
