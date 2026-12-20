from contextlib import contextmanager
from unittest.mock import MagicMock
from uuid import UUID

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import lpg_operations


ORG = UUID("11111111-1111-1111-1111-111111111111")
BRANCH = UUID("22222222-2222-2222-2222-222222222222")
DEVICE = UUID("33333333-3333-3333-3333-333333333333")
GW = UUID("44444444-4444-4444-4444-444444444444")
USER = "55555555-5555-5555-5555-555555555555"
REQ = UUID("66666666-6666-6666-6666-666666666666")


def test_buzzer_settings_request_validates_custom_thresholds():
    with pytest.raises(ValidationError):
        lpg_operations.LpgBuzzerSettingsRequest(
            request_id=REQ,
            enabled=True,
            match_branch=False,
            warn_ppm=50.0,
            crit_ppm=40.0,
        )
    with pytest.raises(ValidationError):
        lpg_operations.LpgBuzzerSettingsRequest(
            request_id=REQ,
            enabled=True,
            match_branch=False,
            warn_ppm=None,
            crit_ppm=80.0,
        )
    ok = lpg_operations.LpgBuzzerSettingsRequest(
        request_id=REQ,
        enabled=True,
        match_branch=True,
    )
    assert ok.match_branch is True


def test_update_lpg_buzzer_settings_rejects_uncalibrated_when_enabled(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = {"mq6_ro_kohm": None}

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(lpg_operations, "_database", db)
    monkeypatch.setattr(
        lpg_operations,
        "_authorize_lpg_access",
        lambda *_a: ({"organization_id": ORG, "role": "owner", "state": "active"}, {"id": BRANCH}),
    )
    monkeypatch.setattr(
        lpg_operations,
        "_load_lpg_device_for_branch",
        lambda *_a, **_kw: {"id": DEVICE, "gateway_id": GW, "source_id": "lpg-01", "status": "active"},
    )
    monkeypatch.setattr(lpg_operations, "_actor_label", lambda *_a: "Owner")

    with pytest.raises(HTTPException) as exc:
        lpg_operations.update_lpg_buzzer_settings(
            BRANCH,
            "lpg-01",
            lpg_operations.LpgBuzzerSettingsRequest(request_id=REQ, enabled=True, match_branch=True),
            user={"id": USER},
        )
    assert exc.value.status_code == 422
    assert "calibrate" in exc.value.detail.lower()


def test_update_lpg_buzzer_settings_and_test_work_without_maintenance_mode(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = {"mq6_ro_kohm": 10.5}
    enqueued = []

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(lpg_operations, "_database", db)
    monkeypatch.setattr(
        lpg_operations,
        "_authorize_lpg_access",
        lambda *_a: ({"organization_id": ORG, "role": "lpg_maintenance", "state": "active"}, {"id": BRANCH}),
    )
    monkeypatch.setattr(
        lpg_operations,
        "_load_lpg_device_for_branch",
        lambda *_a, **_kw: {"id": DEVICE, "gateway_id": GW, "source_id": "lpg-01", "status": "active"},
    )
    monkeypatch.setattr(lpg_operations, "_actor_label", lambda *_a: "Tech")
    monkeypatch.setattr(
        lpg_operations,
        "_enqueue_lpg_command",
        lambda _conn, **kw: (enqueued.append(kw) or {"command_id": str(REQ), "status": "queued"}, True),
    )

    res = lpg_operations.update_lpg_buzzer_settings(
        BRANCH,
        "lpg-01",
        lpg_operations.LpgBuzzerSettingsRequest(request_id=REQ, enabled=True, match_branch=True),
        user={"id": USER},
    )
    assert res["status"] == "queued"
    assert enqueued[0]["action"] == "update_buzzer_settings"

    test_res = lpg_operations.test_lpg_buzzer(
        BRANCH,
        "lpg-01",
        lpg_operations.LpgBuzzerTestRequest(request_id=REQ, mode="alarm", duration_ms=1500),
        user={"id": USER},
    )
    assert test_res["status"] == "queued"
    assert enqueued[1]["action"] == "test_buzzer"
    assert enqueued[1]["arguments"]["mode"] == "alarm"
    assert enqueued[1]["arguments"]["duration_ms"] == 1500


def test_extract_buzzer_status_reads_quality_buzzer():
    status = lpg_operations._extract_buzzer_status(
        {"quality": {"buzzer": {"enabled": True, "warn_v": 1.42, "alarm_v": 2.07, "state": "warning"}}}
    )
    assert status == {"enabled": True, "warn_v": 1.42, "alarm_v": 2.07, "state": "warning"}
    assert lpg_operations._extract_buzzer_status({"quality": {}}) is None
