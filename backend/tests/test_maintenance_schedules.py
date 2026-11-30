"""Focused tests for recurring branch machine maintenance schedules."""

from contextlib import contextmanager
from datetime import date, timedelta
from unittest.mock import MagicMock
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException

import maintenance_schedules as schedules


BRANCH = UUID("44444444-4444-4444-4444-444444444444")
ORG = UUID("33333333-3333-3333-3333-333333333333")
USER = {"id": uuid4()}


def mock_db(conn):
    @contextmanager
    def db(**_kwargs):
        yield conn

    return db


def _device_rows():
    return [
        {"source_id": "washer-sim-01", "label": "Washer 01", "device_type": "washer"},
        {"source_id": "washer-sim-02", "label": "Washer 02", "device_type": "washer"},
        {"source_id": "dryer-sim-01", "label": "Dryer 01", "device_type": "dryer"},
    ]


def test_list_schedules_auto_advances_overdue_recurring_dates_and_persists(monkeypatch):
    today = date(2026, 11, 29)
    monkeypatch.setattr(schedules, "_today_business_date", lambda: today)
    persisted = []
    monkeypatch.setattr(
        schedules,
        "persist_rolled_schedules",
        lambda org_id, branch_id, entries: persisted.append((org_id, branch_id, entries)),
    )
    conn = MagicMock()
    conn.execute.side_effect = [
        MagicMock(
            fetchone=MagicMock(
                return_value={
                    "maintenance_schedules": [
                        {
                            "id": "sched-past",
                            "start_date": "2026-11-14",
                            "next_due_date": "2026-11-28",
                            "interval_days": 14,
                            "machine_source_ids": ["washer-sim-01"],
                            "updated_at": "2026-11-14T01:00:00+00:00",
                        },
                        {
                            "id": "sched-today",
                            "start_date": "2026-11-29",
                            "next_due_date": "2026-11-29",
                            "interval_days": 21,
                            "machine_source_ids": ["washer-sim-01", "washer-sim-02"],
                            "updated_at": "2026-11-29T02:00:00+00:00",
                        },
                    ]
                }
            )
        ),
        MagicMock(fetchall=MagicMock(return_value=_device_rows())),
    ]
    monkeypatch.setattr(schedules, "_database", mock_db(conn))
    monkeypatch.setattr(
        schedules,
        "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "machine_maintenance"}, {}),
    )

    result = schedules.list_branch_maintenance_schedules(BRANCH, USER)
    assert [s["next_due_date"] for s in result["schedules"]] == ["2026-11-29", "2026-12-12"]
    assert result["schedules"][0]["interval_days"] == 21
    assert result["schedules"][0]["interval_label"] == "Every 3 weeks"
    assert result["schedules"][1]["interval_days"] == 14
    assert result["schedules"][1]["interval_label"] == "Every 2 weeks"
    assert len(persisted) == 1
    assert persisted[0][2][1]["next_due_date"] == "2026-12-12"


def test_upsert_merges_machines_when_date_and_interval_match(monkeypatch):
    today = date(2026, 11, 29)
    target = today + timedelta(days=2)
    monkeypatch.setattr(schedules, "_today_business_date", lambda: today)
    conn = MagicMock()
    conn.execute.side_effect = [
        MagicMock(
            fetchone=MagicMock(
                return_value={
                    "maintenance_schedules": [
                        {
                            "id": "sched-1",
                            "start_date": target.isoformat(),
                            "next_due_date": target.isoformat(),
                            "interval_days": 14,
                            "machine_source_ids": ["washer-sim-01"],
                            "updated_at": "2026-11-29T01:00:00+00:00",
                        }
                    ]
                }
            )
        ),
        MagicMock(fetchall=MagicMock(return_value=_device_rows())),
        MagicMock(),
    ]
    monkeypatch.setattr(schedules, "_database", mock_db(conn))
    monkeypatch.setattr(
        schedules,
        "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "owner"}, {}),
    )

    body = schedules.MaintenanceScheduleCreateRequest(
        start_date=target,
        interval_days=14,
        machine_source_ids=["washer-sim-01", "dryer-sim-01"],
    )
    result = schedules.upsert_branch_maintenance_schedule(BRANCH, body, USER)
    assert result["schedule"]["id"] == "sched-1"
    assert result["schedule"]["next_due_date"] == target.isoformat()
    assert result["schedule"]["interval_days"] == 14
    assert result["schedule"]["machine_source_ids"] == ["washer-sim-01", "dryer-sim-01"]
    assert [m["label"] for m in result["schedule"]["machines"]] == ["Washer 01", "Dryer 01"]
    update_call = conn.execute.call_args_list[2]
    assert "update public.branches" in update_call.args[0]
    saved_json = update_call.args[1][0].obj
    assert len(saved_json) == 1
    assert saved_json[0]["machine_source_ids"] == ["washer-sim-01", "dryer-sim-01"]


def test_upsert_accepts_today_as_start_date_and_rejects_past_date(monkeypatch):
    today = date(2026, 11, 29)
    monkeypatch.setattr(schedules, "_today_business_date", lambda: today)
    conn = MagicMock()
    monkeypatch.setattr(schedules, "_database", mock_db(conn))

    past_body = schedules.MaintenanceScheduleCreateRequest(
        start_date=today - timedelta(days=1),
        interval_days=14,
        machine_source_ids=["washer-sim-01"],
    )
    with pytest.raises(HTTPException) as err:
        schedules.upsert_branch_maintenance_schedule(BRANCH, past_body, USER)
    assert err.value.status_code == 422
    conn.execute.assert_not_called()

    conn.execute.side_effect = [
        MagicMock(fetchone=MagicMock(return_value={"maintenance_schedules": []})),
        MagicMock(fetchall=MagicMock(return_value=_device_rows())),
        MagicMock(),
    ]
    monkeypatch.setattr(
        schedules,
        "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "branch_manager"}, {}),
    )
    today_body = schedules.MaintenanceScheduleCreateRequest(
        start_date=today,
        interval_days=21,
        machine_source_ids=["washer-sim-01"],
    )
    result = schedules.upsert_branch_maintenance_schedule(BRANCH, today_body, USER)
    assert result["schedule"]["start_date"] == today.isoformat()
    assert result["schedule"]["next_due_date"] == today.isoformat()
    assert result["schedule"]["interval_days"] == 21


def test_upsert_rejects_unknown_or_foreign_branch_machine(monkeypatch):
    today = date(2026, 11, 29)
    monkeypatch.setattr(schedules, "_today_business_date", lambda: today)
    conn = MagicMock()
    conn.execute.side_effect = [
        MagicMock(fetchone=MagicMock(return_value={"maintenance_schedules": []})),
        MagicMock(fetchall=MagicMock(return_value=_device_rows())),
    ]
    monkeypatch.setattr(schedules, "_database", mock_db(conn))
    monkeypatch.setattr(
        schedules,
        "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "branch_manager"}, {}),
    )

    body = schedules.MaintenanceScheduleCreateRequest(
        start_date=today + timedelta(days=1),
        interval_days=14,
        machine_source_ids=["washer-sim-01", "other-branch-washer"],
    )
    with pytest.raises(HTTPException) as err:
        schedules.upsert_branch_maintenance_schedule(BRANCH, body, USER)
    assert err.value.status_code == 422
    assert "other-branch-washer" in err.value.detail


def test_upsert_enforces_allowed_roles(monkeypatch):
    today = date(2026, 11, 29)
    monkeypatch.setattr(schedules, "_today_business_date", lambda: today)
    conn = MagicMock()
    monkeypatch.setattr(schedules, "_database", mock_db(conn))

    captured_roles = []

    def deny_lpg(_conn, _uid, _branch_id, allowed_roles):
        captured_roles.extend(allowed_roles)
        raise HTTPException(403, "Forbidden for LPG specialist")

    monkeypatch.setattr(schedules, "_authorize_branch_access", deny_lpg)

    body = schedules.MaintenanceScheduleCreateRequest(
        start_date=today + timedelta(days=1),
        interval_days=14,
        machine_source_ids=["washer-sim-01"],
    )
    with pytest.raises(HTTPException) as err:
        schedules.upsert_branch_maintenance_schedule(BRANCH, body, USER)
    assert err.value.status_code == 403
    assert set(captured_roles) == {"owner", "branch_manager", "machine_maintenance"}


def test_delete_removes_matching_schedule_by_id(monkeypatch):
    today = date(2026, 11, 29)
    monkeypatch.setattr(schedules, "_today_business_date", lambda: today)
    conn = MagicMock()
    conn.execute.side_effect = [
        MagicMock(
            fetchone=MagicMock(
                return_value={
                    "maintenance_schedules": [
                        {
                            "id": "sched-a",
                            "start_date": "2026-12-01",
                            "next_due_date": "2026-12-01",
                            "interval_days": 14,
                            "machine_source_ids": ["washer-sim-01"],
                        },
                        {
                            "id": "sched-b",
                            "start_date": "2026-12-05",
                            "next_due_date": "2026-12-05",
                            "interval_days": 21,
                            "machine_source_ids": ["dryer-sim-01"],
                        },
                    ]
                }
            )
        ),
        MagicMock(),
        MagicMock(fetchall=MagicMock(return_value=_device_rows())),
    ]
    monkeypatch.setattr(schedules, "_database", mock_db(conn))
    monkeypatch.setattr(
        schedules,
        "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "machine_maintenance"}, {}),
    )

    result = schedules.delete_branch_maintenance_schedule(BRANCH, "sched-a", USER)
    assert result["deleted"] is True
    assert [s["id"] for s in result["schedules"]] == ["sched-b"]
