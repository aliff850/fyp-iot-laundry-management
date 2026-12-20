import math
from unittest.mock import MagicMock

import lpg_interpreter
import sync_worker


def test_ppm_to_voltage_round_trip_and_quantization():
    cfg = {
        "mq6_vcc_v": 5.0,
        "mq6_rl_kohm": 20.0,
        "mq6_divider_ratio": 1.0,
        "mq6_ro_kohm": 10.0,
        "gas_warn_ppm": 20.0,
        "gas_crit_ppm": 80.0,
    }
    warn_v = lpg_interpreter.ppm_to_voltage_v(20.0, cfg)
    crit_v = lpg_interpreter.ppm_to_voltage_v(80.0, cfg)
    assert warn_v is not None and crit_v is not None
    assert 0.05 <= warn_v < crit_v <= 3.30

    warn_round = lpg_interpreter.estimate_mq6_telemetry(warn_v, cfg)["estimated_ppm"]
    crit_round = lpg_interpreter.estimate_mq6_telemetry(crit_v, cfg)["estimated_ppm"]
    assert math.isclose(warn_round, 20.0, rel_tol=0.15)
    assert math.isclose(crit_round, 80.0, rel_tol=0.15)


def test_ppm_to_voltage_returns_none_when_uncalibrated_or_invalid():
    uncal = {"mq6_ro_kohm": None}
    assert lpg_interpreter.ppm_to_voltage_v(20.0, uncal) is None
    cal = {"mq6_ro_kohm": 10.0}
    assert lpg_interpreter.ppm_to_voltage_v(0.0, cal) is None
    assert lpg_interpreter.ppm_to_voltage_v(-5.0, cal) is None
    assert lpg_interpreter.ppm_to_voltage_v(1e-9, cal) is None


def test_resolve_effective_buzzer_config_match_branch_and_custom():
    node_cfg = {
        "mq6_vcc_v": 5.0,
        "mq6_rl_kohm": 20.0,
        "mq6_divider_ratio": 1.0,
        "mq6_ro_kohm": 10.0,
        "buzzer_enabled": True,
        "buzzer_match_branch": True,
        "buzzer_warn_ppm": 45.0,
        "buzzer_crit_ppm": 120.0,
    }
    branch_alerts = {"lpg_gas_warn_ppm": 25.0, "lpg_gas_crit_ppm": 90.0}
    matched = lpg_interpreter.resolve_effective_buzzer_config(node_cfg, alert_settings=branch_alerts)
    assert matched["buzzer_match_branch"] is True
    assert matched["buzzer_warn_ppm"] == 25.0
    assert matched["buzzer_crit_ppm"] == 90.0
    assert matched["buzzer_warn_v"] == matched["wire_warn_v"] > 0.0
    assert matched["buzzer_alarm_v"] == matched["wire_alarm_v"] > matched["buzzer_warn_v"]

    custom_cfg = dict(node_cfg, buzzer_match_branch=False)
    custom = lpg_interpreter.resolve_effective_buzzer_config(custom_cfg, alert_settings=branch_alerts)
    assert custom["buzzer_match_branch"] is False
    assert custom["buzzer_warn_ppm"] == 45.0
    assert custom["buzzer_crit_ppm"] == 120.0
    assert custom["buzzer_warn_v"] > matched["buzzer_warn_v"]


def test_normalize_buzzer_telemetry_sanitizes_fields():
    assert lpg_interpreter.normalize_buzzer_telemetry(None) is None
    parsed = lpg_interpreter.normalize_buzzer_telemetry(
        {"enabled": 0, "warn_v": 1.423, "alarm_v": 2.074, "state": "ALARM"}
    )
    assert parsed == {"enabled": False, "warn_v": 1.42, "alarm_v": 2.07, "state": "alarm"}
    fallback = lpg_interpreter.normalize_buzzer_telemetry({"enabled": True, "state": "bogus", "warn_v": 9.9})
    assert fallback == {"enabled": True, "warn_v": None, "alarm_v": None, "state": "off"}


def test_sync_worker_allows_mute_without_calibration_and_dispatches_mqtt():
    worker = object.__new__(sync_worker.EdgeSyncWorker)
    worker.gateway_id = "gw-1"
    worker.branch_id = "br-1"
    worker.last_lpg_state_digest = "old"

    conn = MagicMock()
    conn.open = True
    cursor = MagicMock()
    conn.cursor.return_value.__enter__.return_value = cursor
    cursor.fetchone.side_effect = [
        {"source_id": "lpg-01", "capacity_kg": 14.0},
        {
            "mq6_vcc_v": 5.0,
            "mq6_rl_kohm": 20.0,
            "mq6_divider_ratio": 1.0,
            "mq6_ro_kohm": None,
            "mq6_baseline_v": None,
            "gas_warn_ppm": 20.0,
            "gas_crit_ppm": 80.0,
            "cylinder_tare_kg": 15.0,
            "rated_capacity_kg": 14.0,
            "stability_tolerance_kg": 0.25,
            "buzzer_enabled": 1,
            "buzzer_match_branch": 1,
        },
        None,  # active maintenance session not required
        {"lpg_gas_warn_ppm": 20.0, "lpg_gas_crit_ppm": 80.0},
    ]
    worker.get_db_connection = lambda: conn
    dispatched = {}

    def fake_dispatch(source_id, wire_fields, command_id, timeout_seconds=12.0):
        dispatched["source_id"] = source_id
        dispatched["wire_fields"] = wire_fields
        return "succeeded", None, {"hardware_buzzer": {"enabled": False, "warn_v": 0.0, "alarm_v": 0.0, "state": "off"}}

    worker._dispatch_buzzer_mqtt = fake_dispatch
    status, reason, result = worker._execute_lpg_command(
        {
            "command_id": "cmd-1",
            "source_id": "lpg-01",
            "action": "update_buzzer_settings",
            "arguments": {"enabled": False, "match_branch": True, "updated_by": "Owner"},
        }
    )
    assert status == "succeeded"
    assert reason is None
    assert result["buzzer_enabled"] is False
    assert dispatched["wire_fields"]["buzzer_enabled"] is False
    assert worker.last_lpg_state_digest is None


def test_sync_worker_rejects_custom_buzzer_when_uncalibrated():
    worker = object.__new__(sync_worker.EdgeSyncWorker)
    worker.gateway_id = "gw-1"
    worker.branch_id = "br-1"
    conn = MagicMock()
    conn.open = True
    cursor = MagicMock()
    conn.cursor.return_value.__enter__.return_value = cursor
    cursor.fetchone.side_effect = [
        {"source_id": "lpg-01", "capacity_kg": 14.0},
        {"mq6_ro_kohm": None, "gas_warn_ppm": 20.0, "gas_crit_ppm": 80.0},
        None,
        {"lpg_gas_warn_ppm": 20.0, "lpg_gas_crit_ppm": 80.0},
    ]
    worker.get_db_connection = lambda: conn

    status, reason, _ = worker._execute_lpg_command(
        {
            "command_id": "cmd-2",
            "source_id": "lpg-01",
            "action": "update_buzzer_settings",
            "arguments": {"enabled": True, "match_branch": False, "warn_ppm": 30.0, "crit_ppm": 90.0},
        }
    )
    assert status == "failed"
    assert "calibrate" in reason.lower()
