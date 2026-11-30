"""Focused unit checks for single-branch and organization-wide analytics."""

from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal
from unittest.mock import MagicMock
from uuid import UUID

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import branch_analytics
import main

USER_ID = "11111111-1111-1111-1111-111111111111"
ORG_ID = UUID("33333333-3333-3333-3333-333333333333")
BRANCH_A = UUID("44444444-4444-4444-4444-444444444444")
BRANCH_B = UUID("55555555-5555-5555-5555-555555555555")
LPG_DEV_A = UUID("66666666-6666-6666-6666-666666666666")
LPG_DEV_B = UUID("77777777-7777-7777-7777-777777777777")


def _member(role="owner", state="active"):
    return {
        "organization_id": ORG_ID,
        "state": state,
        "role": role,
        "active": True,
        "organization_state": "active",
    }


def test_multi_branch_aggregation_separates_identical_source_ids():
    now_utc = datetime(2026, 11, 16, 2, 30, tzinfo=timezone.utc)  # 10:30 MYT
    result = branch_analytics.aggregate_branch_overview_analytics(
        branch_id="all",
        period="day",
        branch_count=2,
        now_utc=now_utc,
        machines=[
            {
                "branch_id": str(BRANCH_A),
                "branch_name": "MSU Shah Alam",
                "source_id": "sim-washer-01",
                "label": "Washer 01",
                "device_type": "washer",
                "state_payload": None,
            },
            {
                "branch_id": str(BRANCH_B),
                "branch_name": "Subang SS15",
                "source_id": "sim-washer-01",
                "label": "Washer 01",
                "device_type": "washer",
                "state_payload": None,
            },
        ],
        lpg_nodes=[
            {
                "branch_id": str(BRANCH_A),
                "branch_name": "MSU Shah Alam",
                "source_id": "esp32-lpg-01",
                "label": "LPG Sensor",
                "calibrated": True,
            },
            {
                "branch_id": str(BRANCH_B),
                "branch_name": "Subang SS15",
                "source_id": "esp32-lpg-01",
                "label": "LPG Sensor",
                "calibrated": True,
            },
        ],
        cycle_rows=[
            {
                "cycle_id": "cyc-1",
                "gateway_id": "gw-a",
                "branch_id": str(BRANCH_A),
                "source_id": "sim-washer-01",
                "program_id": "quick",
                "price_myr": Decimal("4.00"),
                "running_seconds": 30,
                "outcome": "completed",
                "finished_at": datetime(2026, 11, 16, 1, 15, tzinfo=timezone.utc),  # 09:15 MYT
            },
            {
                "cycle_id": "cyc-2",
                "gateway_id": "gw-b",
                "branch_id": str(BRANCH_B),
                "source_id": "sim-washer-01",
                "program_id": "standard",
                "price_myr": Decimal("6.00"),
                "running_seconds": 60,
                "outcome": "completed",
                "finished_at": datetime(2026, 11, 16, 2, 10, tzinfo=timezone.utc),  # 10:10 MYT
            },
        ],
        daily_runtime_rows=[
            {"gateway_id": "gw-a", "cycle_id": "cyc-1", "local_date": "2026-11-16", "running_seconds": 30},
            {"gateway_id": "gw-b", "cycle_id": "cyc-2", "local_date": "2026-11-16", "running_seconds": 60},
        ],
        telemetry_rows=[
            {
                "branch_id": str(BRANCH_A),
                "source_id": "esp32-lpg-01",
                "effective_at": datetime(2026, 11, 16, 1, 20, tzinfo=timezone.utc),
                "payload": {"estimated_ppm": 10.0},
                "quality": {"ppm_calibrated": True},
            },
            {
                "branch_id": str(BRANCH_B),
                "source_id": "esp32-lpg-01",
                "effective_at": datetime(2026, 11, 16, 1, 25, tzinfo=timezone.utc),
                "payload": {"estimated_ppm": 20.0},
                "quality": {"ppm_calibrated": True},
            },
        ],
    )

    assert result["branch_id"] == "all"
    assert result["branch_count"] == 2
    assert result["summary"]["completed_cycles"] == 2
    assert result["summary"]["running_seconds"] == 90
    assert result["summary"]["estimated_revenue_myr"] == "10.00"
    assert result["summary"]["avg_gas_ppm"] == 15.0
    assert result["summary"]["gas_node_count"] == 2
    assert result["summary"]["gas_aggregation_mode"] == "multi_node_separate"

    assert len(result["machines"]) == 2
    assert result["machines"][0]["branch_name"] == "MSU Shah Alam"
    assert result["machines"][0]["completed_cycles"] == 1
    assert result["machines"][0]["estimated_revenue_myr"] == "4.00"
    assert result["machines"][1]["branch_name"] == "Subang SS15"
    assert result["machines"][1]["completed_cycles"] == 1
    assert result["machines"][1]["estimated_revenue_myr"] == "6.00"

    assert len(result["gas_series"]["nodes"]) == 2
    assert result["gas_series"]["nodes"][0]["branch_name"] == "MSU Shah Alam"
    assert result["gas_series"]["nodes"][0]["period_avg_ppm"] == 10.0
    assert result["gas_series"]["nodes"][1]["branch_name"] == "Subang SS15"
    assert result["gas_series"]["nodes"][1]["period_avg_ppm"] == 20.0

    # Per-node series are returned separately (never cross-averaged between branches)
    assert len(result["gas_series"]["node_series"]) == 2
    ns0, ns1 = result["gas_series"]["node_series"]
    assert ns0["branch_name"] == "MSU Shah Alam"
    assert ns0["source_id"] == "esp32-lpg-01"
    assert [v for v in ns0["values"] if v is not None] == [10.0]
    assert ns1["branch_name"] == "Subang SS15"
    assert ns1["source_id"] == "esp32-lpg-01"
    assert [v for v in ns1["values"] if v is not None] == [20.0]
    assert len(ns0["values"]) == len(result["gas_series"]["series"])
    assert len(ns1["values"]) == len(result["gas_series"]["series"])

    # Branch comparison sorted by revenue descending
    assert [b["branch_name"] for b in result["branch_breakdown"]] == ["Subang SS15", "MSU Shah Alam"]
    assert result["branch_breakdown"][0]["revenue_share_pct"] == 60.0
    assert result["branch_breakdown"][1]["revenue_share_pct"] == 40.0

    # Program mix & pricing share
    assert len(result["program_breakdown"]) == 2
    by_prog = {p["program_id"]: p for p in result["program_breakdown"]}
    assert by_prog["standard"]["estimated_revenue_myr"] == "6.00"
    assert by_prog["standard"]["avg_revenue_myr"] == "6.00"
    assert by_prog["standard"]["share_pct"] == 50.0
    assert by_prog["quick"]["estimated_revenue_myr"] == "4.00"

    # Outcomes & MYT hourly demand
    assert result["cycle_outcomes"] == {
        "completed": 2,
        "stopped": 0,
        "faulted": 0,
        "interrupted": 0,
        "total": 2,
        "completion_rate_pct": 100.0,
    }
    assert len(result["hourly_demand"]) == 24
    assert result["hourly_demand"][9]["hour_label"] == "09:00"
    assert result["hourly_demand"][9]["completed_cycles"] == 1
    assert result["hourly_demand"][9]["estimated_revenue_myr"] == "4.00"
    assert result["hourly_demand"][10]["hour_label"] == "10:00"
    assert result["hourly_demand"][10]["completed_cycles"] == 1
    assert result["hourly_demand"][10]["estimated_revenue_myr"] == "6.00"


def test_cycle_outcomes_counts_stopped_faulted_and_interrupted():
    now_utc = datetime(2026, 11, 16, 4, 0, tzinfo=timezone.utc)
    result = branch_analytics.aggregate_branch_overview_analytics(
        branch_id=str(BRANCH_A),
        period="day",
        now_utc=now_utc,
        machines=[{"source_id": "sim-washer-01", "label": "Washer 01", "device_type": "washer"}],
        lpg_nodes=[],
        cycle_rows=[
            {
                "cycle_id": "c1",
                "source_id": "sim-washer-01",
                "program_id": "quick",
                "price_myr": Decimal("4.00"),
                "running_seconds": 30,
                "outcome": "completed",
                "finished_at": datetime(2026, 11, 16, 2, 0, tzinfo=timezone.utc),
            },
            {
                "cycle_id": "c2",
                "source_id": "sim-washer-01",
                "program_id": "quick",
                "price_myr": Decimal("4.00"),
                "running_seconds": 10,
                "outcome": "stopped",
                "finished_at": datetime(2026, 11, 16, 2, 10, tzinfo=timezone.utc),
            },
            {
                "cycle_id": "c3",
                "source_id": "sim-washer-01",
                "program_id": "standard",
                "price_myr": Decimal("6.00"),
                "running_seconds": 15,
                "outcome": "faulted",
                "finished_at": datetime(2026, 11, 16, 2, 20, tzinfo=timezone.utc),
            },
            {
                "cycle_id": "c4",
                "source_id": "sim-washer-01",
                "program_id": "standard",
                "price_myr": Decimal("6.00"),
                "running_seconds": 5,
                "outcome": "interrupted",
                "finished_at": datetime(2026, 11, 16, 2, 30, tzinfo=timezone.utc),
            },
        ],
        daily_runtime_rows=[],
        telemetry_rows=[],
    )

    assert result["summary"]["completed_cycles"] == 1
    assert result["summary"]["estimated_revenue_myr"] == "4.00"
    assert result["cycle_outcomes"] == {
        "completed": 1,
        "stopped": 1,
        "faulted": 1,
        "interrupted": 1,
        "total": 4,
        "completion_rate_pct": 25.0,
    }


@pytest.mark.parametrize("role", ["branch_manager", "machine_maintenance", "lpg_maintenance"])
def test_organization_analytics_rejects_non_owner_roles(monkeypatch, role):
    conn = MagicMock()
    monkeypatch.setattr(branch_analytics, "_membership", lambda _c, _u: _member(role=role, state="active"))

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_analytics, "_database", db)
    with pytest.raises(HTTPException) as exc:
        branch_analytics.get_organization_analytics(period="day", user={"id": USER_ID})
    assert exc.value.status_code == 403


def test_organization_analytics_handles_zero_branches(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = []
    monkeypatch.setattr(branch_analytics, "_membership", lambda _c, _u: _member(role="owner", state="active"))

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_analytics, "_database", db)
    result = branch_analytics.get_organization_analytics(period="week", user={"id": USER_ID})
    assert result["branch_id"] == "all"
    assert result["branch_count"] == 0
    assert result["summary"]["completed_cycles"] == 0
    assert result["summary"]["estimated_revenue_myr"] == "0.00"
    assert result["summary"]["avg_gas_ppm"] is None
    assert result["machines"] == []
    assert result["branch_breakdown"] == []
    assert result["program_breakdown"] == []
    assert result["cycle_outcomes"]["completion_rate_pct"] is None
    assert len(result["hourly_demand"]) == 24


def test_organization_analytics_queries_all_owner_branches(monkeypatch):
    conn = MagicMock()
    monkeypatch.setattr(branch_analytics, "_membership", lambda _c, _u: _member(role="owner", state="active"))

    res_branches = MagicMock()
    res_branches.fetchall.return_value = [{"id": BRANCH_A}, {"id": BRANCH_B}]
    res_machines = MagicMock()
    res_machines.fetchall.return_value = [
        {
            "source_id": "sim-washer-01",
            "label": "Washer 01",
            "device_type": "washer",
            "branch_id": BRANCH_A,
            "branch_name": "Branch A",
            "state_payload": None,
        }
    ]
    res_lpg = MagicMock()
    res_lpg.fetchall.return_value = [
        {
            "id": LPG_DEV_A,
            "source_id": "esp32-lpg-01",
            "label": "Node 1",
            "branch_id": BRANCH_A,
            "branch_name": "Branch A",
            "calibrated": False,
        }
    ]
    res_cycles = MagicMock()
    res_cycles.fetchall.return_value = []
    res_telemetry = MagicMock()
    res_telemetry.fetchall.return_value = []
    res_incidents = MagicMock()
    res_incidents.fetchall.return_value = []
    res_reports = MagicMock()
    res_reports.fetchall.return_value = []

    conn.execute.side_effect = [
        res_branches,
        res_machines,
        res_lpg,
        res_cycles,
        res_telemetry,
        res_incidents,
        res_reports,
    ]

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_analytics, "_database", db)
    result = branch_analytics.get_organization_analytics(period="day", user={"id": USER_ID})

    assert result["branch_id"] == "all"
    assert result["branch_count"] == 2
    assert len(result["machines"]) == 1
    assert result["machines"][0]["branch_name"] == "Branch A"
    assert result["incident_metrics"]["total_incidents"] == 0
    assert conn.execute.call_args_list[0].args[1] == (ORG_ID,)
    assert conn.execute.call_args_list[1].args[1] == ([BRANCH_A, BRANCH_B], ORG_ID)


def test_organization_analytics_route_not_retired_by_middleware():
    client = TestClient(main.app)
    res = client.get("/organization/analytics?period=day")
    assert res.status_code != 410
    assert res.status_code in (401, 403)


def test_incident_metrics_aggregation_deduplicates_and_computes_mtta_mttr():
    from datetime import timedelta

    now_utc = datetime(2026, 11, 16, 4, 0, tzinfo=timezone.utc)  # 12:00 MYT
    opened_a = datetime(2026, 11, 16, 1, 0, tzinfo=timezone.utc)  # 09:00 MYT
    opened_b = datetime(2026, 11, 16, 2, 10, tzinfo=timezone.utc)  # 10:10 MYT
    opened_c = datetime(2026, 11, 16, 2, 40, tzinfo=timezone.utc)  # 10:40 MYT
    stale_outside = datetime(2026, 11, 14, 1, 0, tzinfo=timezone.utc)

    inc_a = {
        "id": "11111111-1111-1111-1111-11111111111a",
        "branch_id": str(BRANCH_A),
        "source_id": "sim-washer-01",
        "domain": "machine",
        "severity": "critical",
        "workflow_state": "resolved",
        "opened_at": opened_a,
        "acknowledged_at": opened_a + timedelta(minutes=5),
        "resolved_at": opened_a + timedelta(minutes=30),
    }
    inc_b = {
        "id": "11111111-1111-1111-1111-11111111111b",
        "branch_id": str(BRANCH_B),
        "source_id": "esp32-lpg-01",
        "domain": "lpg",
        "severity": "warning",
        "workflow_state": "acknowledged",
        "opened_at": opened_b,
        "acknowledged_at": opened_b + timedelta(minutes=15),
        "resolved_at": None,
    }
    inc_c = {
        "id": "11111111-1111-1111-1111-11111111111c",
        "branch_id": str(BRANCH_A),
        "source_id": "sim-dryer-01",
        "domain": "machine",
        "severity": "warning",
        "workflow_state": "open",
        "opened_at": opened_c,
        # Clock-skew negative duration must be excluded from average
        "acknowledged_at": opened_c - timedelta(minutes=2),
        "resolved_at": None,
    }
    inc_old = {
        "id": "11111111-1111-1111-1111-11111111111d",
        "branch_id": str(BRANCH_A),
        "source_id": "sim-washer-01",
        "domain": "machine",
        "severity": "critical",
        "workflow_state": "resolved",
        "opened_at": stale_outside,
        "acknowledged_at": stale_outside + timedelta(minutes=1),
        "resolved_at": stale_outside + timedelta(minutes=2),
    }

    result = branch_analytics.aggregate_branch_overview_analytics(
        branch_id="all",
        period="day",
        now_utc=now_utc,
        machines=[],
        lpg_nodes=[],
        cycle_rows=[],
        daily_runtime_rows=[],
        telemetry_rows=[],
        incident_rows=[inc_a, dict(inc_a), inc_b, inc_c, inc_old],
    )

    metrics = result["incident_metrics"]
    assert result["summary"]["incidents_total"] == 3
    assert metrics["total_incidents"] == 3
    assert metrics["open_count"] == 1
    assert metrics["acknowledged_count"] == 1
    assert metrics["resolved_count"] == 1
    assert metrics["critical_count"] == 1
    assert metrics["warning_count"] == 2
    assert metrics["machine_count"] == 2
    assert metrics["lpg_count"] == 1
    assert metrics["avg_acknowledge_minutes"] == 10.0  # (5 + 15) / 2
    assert metrics["ack_sample_count"] == 2
    assert metrics["avg_resolve_minutes"] == 30.0
    assert metrics["resolve_sample_count"] == 1
    by_label = {pt["label"]: pt for pt in metrics["series"]}
    assert by_label["09:00"] == {
        "bucket": "2026-11-16T09:00",
        "label": "09:00",
        "total": 1,
        "warning": 0,
        "critical": 1,
        "resolved": 1,
    }
    assert by_label["10:00"] == {
        "bucket": "2026-11-16T10:00",
        "label": "10:00",
        "total": 2,
        "warning": 2,
        "critical": 0,
        "resolved": 0,
    }


def test_incident_metrics_returns_none_durations_when_unacknowledged(monkeypatch):
    conn = MagicMock()
    monkeypatch.setattr(branch_analytics, "_membership", lambda _c, _u: _member(role="machine_maintenance", state="active"))

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_analytics, "_database", db)
    with pytest.raises(HTTPException) as exc:
        branch_analytics.get_branch_overview_analytics(branch_id=BRANCH_A, period="day", user={"id": USER_ID})
    assert exc.value.status_code == 403

    empty_res = branch_analytics.aggregate_branch_overview_analytics(
        branch_id=str(BRANCH_A),
        period="week",
        now_utc=datetime(2026, 11, 16, 4, 0, tzinfo=timezone.utc),
        machines=[],
        lpg_nodes=[],
        cycle_rows=[],
        daily_runtime_rows=[],
        telemetry_rows=[],
        incident_rows=[
            {
                "id": "22222222-2222-2222-2222-22222222222a",
                "branch_id": str(BRANCH_A),
                "source_id": "sim-washer-01",
                "domain": "machine",
                "severity": "warning",
                "workflow_state": "open",
                "opened_at": datetime(2026, 11, 16, 3, 0, tzinfo=timezone.utc),
                "acknowledged_at": None,
                "resolved_at": None,
            }
        ],
    )
    assert empty_res["incident_metrics"]["avg_acknowledge_minutes"] is None
    assert empty_res["incident_metrics"]["avg_resolve_minutes"] is None
    assert empty_res["incident_metrics"]["ack_sample_count"] == 0
    assert empty_res["incident_metrics"]["resolve_sample_count"] == 0

    fuel_filtered = branch_analytics.aggregate_branch_overview_analytics(
        branch_id=str(BRANCH_A),
        period="week",
        now_utc=datetime(2026, 11, 16, 4, 0, tzinfo=timezone.utc),
        machines=[],
        lpg_nodes=[],
        cycle_rows=[],
        daily_runtime_rows=[],
        telemetry_rows=[],
        incident_rows=[
            {
                "id": "33333333-3333-3333-3333-33333333333a",
                "branch_id": str(BRANCH_A),
                "source_id": "esp32-lpg-01",
                "domain": "lpg",
                "condition_key": "lpg_fuel",
                "severity": "critical",
                "workflow_state": "open",
                "opened_at": datetime(2026, 11, 16, 3, 0, tzinfo=timezone.utc),
                "acknowledged_at": None,
                "resolved_at": None,
            }
        ],
    )
    assert fuel_filtered["incident_metrics"]["total_incidents"] == 0
    assert "condition_key <> 'lpg_fuel'" in inspect_source_fetch_sql()


def inspect_source_fetch_sql() -> str:
    import inspect

    return inspect.getsource(branch_analytics._fetch_analytics_for_branches).lower()


def test_machine_maintenance_branch_analytics_redacts_revenue(monkeypatch):
    conn = MagicMock()

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_analytics, "_database", db)
    monkeypatch.setattr(
        branch_analytics,
        "_authorize_branch_access",
        lambda _conn, _uid, _bid, allowed_roles: (
            {"organization_id": ORG_ID, "role": "machine_maintenance"},
            {"id": BRANCH_A, "name": "MSU Shah Alam"},
        )
        if "machine_maintenance" in allowed_roles
        else (_ for _ in ()).throw(HTTPException(403, "Forbidden")),
    )
    monkeypatch.setattr(
        branch_analytics,
        "_fetch_analytics_for_branches",
        lambda **_kwargs: {
            "branch_id": str(BRANCH_A),
            "period": "day",
            "granularity": "hour",
            "timezone": "Asia/Kuala_Lumpur",
            "coverage": "recorded_cloud_telemetry",
            "summary": {
                "completed_cycles": 5,
                "running_seconds": 300,
                "running_minutes": 5.0,
                "estimated_revenue_myr": "30.00",
                "avg_gas_ppm": None,
                "gas_node_count": 0,
                "total_lpg_nodes": 0,
                "gas_aggregation_mode": "uncalibrated",
                "complaints_total": None,
                "incidents_total": 0,
            },
            "machines": [
                {
                    "source_id": "washer-01",
                    "label": "Washer 01",
                    "completed_cycles": 5,
                    "running_minutes": 5.0,
                    "estimated_revenue_myr": "30.00",
                }
            ],
            "programs": [{"program_id": "standard", "estimated_revenue_myr": "30.00"}],
            "revenue_series": [{"bucket": "10:00", "period_revenue_myr": "30.00"}],
            "gas_series": {"aggregation_mode": "uncalibrated", "node_count": 0, "nodes": [], "series": []},
            "complaints": {"implemented": False, "source": "deferred_customer_app", "total": None, "series": []},
        },
    )

    res = branch_analytics.get_branch_overview_analytics(
        BRANCH_A, period="day", user={"id": USER_ID}
    )
    assert res["summary"]["completed_cycles"] == 5
    assert res["summary"]["estimated_revenue_myr"] == "0.00"
    assert res["machines"][0]["estimated_revenue_myr"] == "0.00"
    assert res["revenue_series"] == []


def test_all_time_period_aggregates_history_older_than_30_days():
    now_utc = datetime(2026, 11, 29, 8, 0, tzinfo=timezone.utc)
    result = branch_analytics.aggregate_branch_overview_analytics(
        branch_id=str(BRANCH_A),
        period="all",
        now_utc=now_utc,
        machines=[
            {
                "branch_id": str(BRANCH_A),
                "branch_name": "MSU Shah Alam",
                "source_id": "sim-washer-01",
                "label": "Washer 01",
                "device_type": "washer",
                "state_payload": None,
            }
        ],
        lpg_nodes=[],
        cycle_rows=[
            {
                "cycle_id": "cyc-old",
                "gateway_id": "gw-a",
                "branch_id": str(BRANCH_A),
                "source_id": "sim-washer-01",
                "program_id": "standard",
                "price_myr": Decimal("6.00"),
                "running_seconds": 1800,
                "outcome": "completed",
                "finished_at": datetime(2026, 9, 15, 4, 0, tzinfo=timezone.utc),
            },
            {
                "cycle_id": "cyc-new",
                "gateway_id": "gw-a",
                "branch_id": str(BRANCH_A),
                "source_id": "sim-washer-01",
                "program_id": "standard",
                "price_myr": Decimal("6.00"),
                "running_seconds": 1800,
                "outcome": "completed",
                "finished_at": datetime(2026, 11, 29, 6, 0, tzinfo=timezone.utc),
            },
        ],
        daily_runtime_rows=[
            {"gateway_id": "gw-a", "cycle_id": "cyc-old", "local_date": "2026-09-15", "running_seconds": 1800},
            {"gateway_id": "gw-a", "cycle_id": "cyc-new", "local_date": "2026-11-29", "running_seconds": 1800},
        ],
        telemetry_rows=[],
        incident_rows=[],
    )
    assert result["period"] == "all"
    assert result["granularity"] == "day"
    assert result["summary"]["completed_cycles"] == 2
    assert result["summary"]["running_minutes"] == 60.0
    assert result["summary"]["estimated_revenue_myr"] == "12.00"
    assert result["revenue_series"][0]["bucket"] == "2026-09-15"
    assert result["revenue_series"][-1]["bucket"] == "2026-11-29"


def test_aggregate_customer_complaints_counts_and_categories():
    now_utc = datetime(2026, 11, 15, 6, 30, tzinfo=timezone.utc)  # 14:30 MYT
    result = branch_analytics.aggregate_branch_overview_analytics(
        branch_id=str(BRANCH_A),
        period="day",
        machines=[],
        lpg_nodes=[],
        cycle_rows=[],
        daily_runtime_rows=[],
        telemetry_rows=[],
        now_utc=now_utc,
        customer_report_rows=[
            {
                "id": "r1",
                "branch_id": str(BRANCH_A),
                "category": "payment_qr",
                "status": "received",
                "created_at": datetime(2026, 11, 15, 1, 10, tzinfo=timezone.utc),  # 09:10 MYT
            },
            {
                "id": "r2",
                "branch_id": str(BRANCH_A),
                "category": "wont_start",
                "status": "investigating",
                "created_at": datetime(2026, 11, 15, 1, 25, tzinfo=timezone.utc),  # 09:25 MYT
            },
            {
                "id": "r3",
                "branch_id": str(BRANCH_A),
                "category": "payment_qr",
                "status": "resolved",
                "created_at": datetime(2026, 11, 15, 2, 5, tzinfo=timezone.utc),  # 10:05 MYT
            },
            {
                "id": "r4",
                "branch_id": str(BRANCH_A),
                "category": "cleanliness",
                "status": "dismissed",
                "created_at": datetime(2026, 11, 15, 2, 40, tzinfo=timezone.utc),  # 10:40 MYT
            },
        ],
    )

    assert result["summary"]["complaints_total"] == 4
    complaints = result["complaints"]
    assert complaints["implemented"] is True
    assert complaints["source"] == "customer_reports"
    assert complaints["total"] == 4
    assert complaints["active_count"] == 2
    assert complaints["resolved_count"] == 1
    assert complaints["dismissed_count"] == 1
    assert [c["category"] for c in complaints["categories"]] == [
        "payment_qr",
        "wont_start",
        "cleanliness",
    ]
    assert complaints["categories"][0] == {
        "category": "payment_qr",
        "label": "Payment / QR",
        "count": 2,
    }

    by_bucket = {pt["bucket"]: pt for pt in complaints["series"]}
    assert by_bucket["2026-11-15T09:00"]["count"] == 2
    assert by_bucket["2026-11-15T09:00"]["by_category"] == {
        "payment_qr": 1,
        "wont_start": 1,
    }
    assert by_bucket["2026-11-15T10:00"]["count"] == 2
    assert by_bucket["2026-11-15T10:00"]["by_category"] == {
        "payment_qr": 1,
        "cleanliness": 1,
    }
