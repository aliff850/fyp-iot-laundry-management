"""Shared edge-owned LPG gas concentration estimation and tank-swap stability checks.

Implements one edge interpretation used by MQTT ingestion, the Pi 5 local dashboard,
and synced telemetry payloads (PRD Section 6.4 FE-04..FE-07, S-08, S-09).
"""

import json
import math
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

DEFAULT_MQ6_VCC_V = 5.0
DEFAULT_MQ6_RL_KOHM = 20.0
DEFAULT_MQ6_DIVIDER_RATIO = 1.0
DEFAULT_GAS_WARN_PPM = 20.0
DEFAULT_GAS_CRIT_PPM = 80.0
DEFAULT_STABILITY_TOLERANCE_KG = 0.25
BUZZER_MIN_VOLTAGE_V = 0.05
BUZZER_MAX_VOLTAGE_V = 3.30
BUZZER_VALID_STATES = frozenset({"off", "warning", "alarm", "test", "test_alarm"})

DEFAULT_LPG_HISTORY_CHECKPOINT_SECONDS = 900
DEFAULT_LPG_MIN_WEIGHT_HISTORY_SECONDS = 30
DEFAULT_DEADBAND_WEIGHT_KG = 0.25
DEFAULT_DEADBAND_PERCENT = 2.0
DEFAULT_DEADBAND_VOLTAGE_V = 0.08
DEFAULT_DEADBAND_PPM = 3.0
DEFAULT_DEADBAND_TEMP_C = 1.0
DEFAULT_DEADBAND_HUMIDITY_PCT = 5.0
MAX_PRESENCE_RECENT_SAMPLES = 12
GAS_BURST_CONDITIONS = frozenset({"warning", "critical", "out_of_range"})

# Winsen MQ-6 LPG log-log curve fit (~2.0 at 200 ppm, 1.0 at 1000 ppm, ~0.4 at 10000 ppm)
# and datasheet clean-air Rs/R0 ratio (~10.0).
MQ6_CURVE_A = 1000.0
MQ6_CURVE_B = -2.42
MQ6_CLEAN_AIR_RS_R0_RATIO = 10.0
MAX_ESTIMATED_PPM = 25000.0


def finite_float(value: Any) -> Optional[float]:
    if isinstance(value, bool):
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


def normalize_alert_settings(raw: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    cfg = raw or {}
    warn_ppm = finite_float(cfg.get("lpg_gas_warn_ppm") if "lpg_gas_warn_ppm" in cfg else cfg.get("gas_warn_ppm"))
    crit_ppm = finite_float(cfg.get("lpg_gas_crit_ppm") if "lpg_gas_crit_ppm" in cfg else cfg.get("gas_crit_ppm"))
    low_warn_kg = finite_float(cfg.get("lpg_low_warn_kg") if "lpg_low_warn_kg" in cfg else cfg.get("low_lpg_warn_kg"))
    low_crit_kg = finite_float(cfg.get("lpg_low_crit_kg") if "lpg_low_crit_kg" in cfg else cfg.get("low_lpg_crit_kg"))

    resolved_warn = warn_ppm if warn_ppm and warn_ppm > 0 else DEFAULT_GAS_WARN_PPM
    resolved_crit = crit_ppm if crit_ppm and crit_ppm > resolved_warn else max(DEFAULT_GAS_CRIT_PPM, resolved_warn * 2.0)
    resolved_low_warn_kg = low_warn_kg if low_warn_kg is not None and low_warn_kg > 0 else None
    resolved_low_crit_kg = low_crit_kg if low_crit_kg is not None and low_crit_kg >= 0 else None
    if (
        resolved_low_warn_kg is not None
        and resolved_low_crit_kg is not None
        and resolved_low_crit_kg >= resolved_low_warn_kg
    ):
        resolved_low_crit_kg = None
    return {
        "gas_warn_ppm": resolved_warn,
        "gas_crit_ppm": resolved_crit,
        "low_lpg_warn_kg": resolved_low_warn_kg,
        "low_lpg_crit_kg": resolved_low_crit_kg,
    }


def normalize_node_config(
    raw: Optional[Dict[str, Any]],
    alert_settings: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    cfg = raw or {}
    vcc_v = finite_float(cfg.get("mq6_vcc_v"))
    rl_kohm = finite_float(cfg.get("mq6_rl_kohm"))
    divider_ratio = finite_float(cfg.get("mq6_divider_ratio"))
    ro_kohm = finite_float(cfg.get("mq6_ro_kohm"))
    baseline_v = finite_float(cfg.get("mq6_baseline_v"))
    tare_kg = finite_float(cfg.get("cylinder_tare_kg"))
    rated_cap_kg = finite_float(cfg.get("rated_capacity_kg"))
    tol_kg = finite_float(cfg.get("stability_tolerance_kg"))
    alerts = normalize_alert_settings(alert_settings if isinstance(alert_settings, dict) else cfg)

    raw_bz_enabled = cfg.get("buzzer_enabled")
    buzzer_enabled = True if raw_bz_enabled is None else bool(raw_bz_enabled)
    raw_bz_match = cfg.get("buzzer_match_branch")
    buzzer_match_branch = True if raw_bz_match is None else bool(raw_bz_match)
    bz_warn_ppm = finite_float(cfg.get("buzzer_warn_ppm"))
    bz_crit_ppm = finite_float(cfg.get("buzzer_crit_ppm"))
    bz_warn_v = finite_float(cfg.get("buzzer_warn_v"))
    bz_alarm_v = finite_float(cfg.get("buzzer_alarm_v"))

    return {
        "mq6_vcc_v": vcc_v if vcc_v and vcc_v > 0 else DEFAULT_MQ6_VCC_V,
        "mq6_rl_kohm": rl_kohm if rl_kohm and rl_kohm > 0 else DEFAULT_MQ6_RL_KOHM,
        "mq6_divider_ratio": divider_ratio if divider_ratio and divider_ratio > 0 else DEFAULT_MQ6_DIVIDER_RATIO,
        "mq6_ro_kohm": ro_kohm if ro_kohm and ro_kohm > 0 else None,
        "mq6_baseline_v": baseline_v if baseline_v and baseline_v > 0 else None,
        "gas_warn_ppm": alerts["gas_warn_ppm"],
        "gas_crit_ppm": alerts["gas_crit_ppm"],
        "low_lpg_warn_kg": alerts["low_lpg_warn_kg"],
        "low_lpg_crit_kg": alerts["low_lpg_crit_kg"],
        "cylinder_tare_kg": tare_kg if tare_kg is not None and tare_kg >= 0 else None,
        "rated_capacity_kg": rated_cap_kg if rated_cap_kg is not None and rated_cap_kg > 0 else None,
        "stability_tolerance_kg": tol_kg if tol_kg is not None and tol_kg > 0 else DEFAULT_STABILITY_TOLERANCE_KG,
        "buzzer_enabled": buzzer_enabled,
        "buzzer_match_branch": buzzer_match_branch,
        "buzzer_warn_ppm": round(bz_warn_ppm, 1) if bz_warn_ppm is not None and bz_warn_ppm > 0 else None,
        "buzzer_crit_ppm": round(bz_crit_ppm, 1) if bz_crit_ppm is not None and bz_crit_ppm > 0 else None,
        "buzzer_warn_v": round(bz_warn_v, 2) if bz_warn_v is not None and (bz_warn_v == 0.0 or BUZZER_MIN_VOLTAGE_V <= bz_warn_v <= BUZZER_MAX_VOLTAGE_V) else None,
        "buzzer_alarm_v": round(bz_alarm_v, 2) if bz_alarm_v is not None and (bz_alarm_v == 0.0 or BUZZER_MIN_VOLTAGE_V <= bz_alarm_v <= BUZZER_MAX_VOLTAGE_V) else None,
    }


def normalize_buzzer_telemetry(raw: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    enabled = bool(raw.get("enabled", True))
    warn_v = finite_float(raw.get("warn_v"))
    alarm_v = finite_float(raw.get("alarm_v"))
    state_raw = str(raw.get("state") or "off").strip().lower()
    state = state_raw if state_raw in BUZZER_VALID_STATES else "off"
    return {
        "enabled": enabled,
        "warn_v": round(warn_v, 2) if warn_v is not None and 0.0 <= warn_v <= BUZZER_MAX_VOLTAGE_V else None,
        "alarm_v": round(alarm_v, 2) if alarm_v is not None and 0.0 <= alarm_v <= BUZZER_MAX_VOLTAGE_V else None,
        "state": state,
    }


def ppm_to_voltage_v(
    ppm: Any,
    raw_config: Optional[Dict[str, Any]] = None,
) -> Optional[float]:
    target_ppm = finite_float(ppm)
    if target_ppm is None or target_ppm <= 0.0:
        return None
    cfg = normalize_node_config(raw_config)
    ro_kohm = cfg["mq6_ro_kohm"]
    vcc_v = cfg["mq6_vcc_v"]
    rl_kohm = cfg["mq6_rl_kohm"]
    divider_ratio = cfg["mq6_divider_ratio"]
    if ro_kohm is None or ro_kohm <= 0.0 or vcc_v <= 0.0 or rl_kohm <= 0.0 or divider_ratio <= 0.0:
        return None
    ratio = (target_ppm / MQ6_CURVE_A) ** (1.0 / MQ6_CURVE_B)
    if not math.isfinite(ratio) or ratio <= 0.0:
        return None
    rs_kohm = ro_kohm * ratio
    v_rl = (vcc_v * rl_kohm) / (rs_kohm + rl_kohm)
    v_adc = v_rl / divider_ratio
    if not math.isfinite(v_adc):
        return None
    rounded = round(v_adc, 2)
    if rounded < BUZZER_MIN_VOLTAGE_V or rounded > BUZZER_MAX_VOLTAGE_V:
        return None
    return rounded


def resolve_effective_buzzer_config(
    raw_node_config: Optional[Dict[str, Any]],
    alert_settings: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    cfg = normalize_node_config(raw_node_config, alert_settings=alert_settings)
    enabled = bool(cfg["buzzer_enabled"])
    match_branch = bool(cfg["buzzer_match_branch"])
    if match_branch:
        warn_ppm = cfg["gas_warn_ppm"]
        crit_ppm = cfg["gas_crit_ppm"]
    else:
        warn_ppm = cfg["buzzer_warn_ppm"]
        crit_ppm = cfg["buzzer_crit_ppm"]
    warn_v = ppm_to_voltage_v(warn_ppm, cfg) if warn_ppm is not None and warn_ppm > 0 else None
    alarm_v = ppm_to_voltage_v(crit_ppm, cfg) if crit_ppm is not None and crit_ppm > 0 else None
    if warn_v is not None and alarm_v is not None and alarm_v < warn_v:
        alarm_v = warn_v
    return {
        "buzzer_enabled": enabled,
        "buzzer_match_branch": match_branch,
        "buzzer_warn_ppm": round(warn_ppm, 1) if warn_ppm is not None and warn_ppm > 0 else None,
        "buzzer_crit_ppm": round(crit_ppm, 1) if crit_ppm is not None and crit_ppm > 0 else None,
        "buzzer_warn_v": warn_v,
        "buzzer_alarm_v": alarm_v,
        "wire_warn_v": warn_v if warn_v is not None else 0.0,
        "wire_alarm_v": alarm_v if alarm_v is not None else 0.0,
    }


def resolve_low_lpg_band(
    lpg_percent: Any,
    lpg_weight_kg: Any = None,
    node_config: Optional[Dict[str, Any]] = None,
) -> Optional[str]:
    cfg = node_config or {}
    warn_kg = finite_float(cfg.get("low_lpg_warn_kg"))
    crit_kg = finite_float(cfg.get("low_lpg_crit_kg"))
    if (warn_kg is not None and warn_kg > 0) or (crit_kg is not None and crit_kg >= 0):
        weight_val = finite_float(lpg_weight_kg)
        if weight_val is None or weight_val < 0.0:
            return None
        if crit_kg is not None and crit_kg >= 0 and weight_val <= crit_kg:
            return "critical"
        if warn_kg is not None and warn_kg > 0 and weight_val <= warn_kg:
            return "low"
        return "normal"

    pct = finite_float(lpg_percent)
    if pct is None or pct < 0.0 or pct > 100.0:
        return None
    if pct < LPG_CRITICAL_ENTRY_PCT:
        return "critical"
    if pct < LPG_LOW_ENTRY_PCT:
        return "low"
    return "normal"


def voltage_to_rs_kohm(
    voltage_v: Any,
    vcc_v: float = DEFAULT_MQ6_VCC_V,
    rl_kohm: float = DEFAULT_MQ6_RL_KOHM,
    divider_ratio: float = DEFAULT_MQ6_DIVIDER_RATIO,
) -> Optional[float]:
    measured_v = finite_float(voltage_v)
    if measured_v is None or measured_v <= 0.01 or vcc_v <= 0.0 or rl_kohm <= 0.0 or divider_ratio <= 0.0:
        return None
    v_rl = measured_v * divider_ratio
    if v_rl <= 0.01 or v_rl >= vcc_v - 0.01:
        return None
    return round(rl_kohm * (vcc_v - v_rl) / v_rl, 3)


def derive_ro_from_clean_air(
    voltage_v: Any,
    vcc_v: float = DEFAULT_MQ6_VCC_V,
    rl_kohm: float = DEFAULT_MQ6_RL_KOHM,
    divider_ratio: float = DEFAULT_MQ6_DIVIDER_RATIO,
) -> Optional[float]:
    rs_kohm = voltage_to_rs_kohm(voltage_v, vcc_v=vcc_v, rl_kohm=rl_kohm, divider_ratio=divider_ratio)
    if rs_kohm is None:
        return None
    return round(rs_kohm / MQ6_CLEAN_AIR_RS_R0_RATIO, 3)


def estimate_mq6_telemetry(voltage_v: Any, raw_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    cfg = normalize_node_config(raw_config)
    measured_v = finite_float(voltage_v)
    rs_kohm = voltage_to_rs_kohm(
        measured_v,
        vcc_v=cfg["mq6_vcc_v"],
        rl_kohm=cfg["mq6_rl_kohm"],
        divider_ratio=cfg["mq6_divider_ratio"],
    )

    if measured_v is None:
        return {
            "estimated_ppm": None,
            "ppm_calibrated": False,
            "rs_kohm": None,
            "mq6_ro_kohm": cfg["mq6_ro_kohm"],
            "mq6_baseline_v": cfg["mq6_baseline_v"],
            "gas_condition": "unavailable",
        }

    if rs_kohm is None:
        return {
            "estimated_ppm": None,
            "ppm_calibrated": False,
            "rs_kohm": None,
            "mq6_ro_kohm": cfg["mq6_ro_kohm"],
            "mq6_baseline_v": cfg["mq6_baseline_v"],
            "gas_condition": "out_of_range",
        }

    ro_kohm = cfg["mq6_ro_kohm"]
    if ro_kohm is None:
        return {
            "estimated_ppm": None,
            "ppm_calibrated": False,
            "rs_kohm": rs_kohm,
            "mq6_ro_kohm": None,
            "mq6_baseline_v": cfg["mq6_baseline_v"],
            "gas_condition": "unconfigured",
        }

    ratio = rs_kohm / ro_kohm
    if ratio <= 0.0:
        return {
            "estimated_ppm": None,
            "ppm_calibrated": False,
            "rs_kohm": rs_kohm,
            "mq6_ro_kohm": ro_kohm,
            "mq6_baseline_v": cfg["mq6_baseline_v"],
            "gas_condition": "out_of_range",
        }

    ppm = min(MAX_ESTIMATED_PPM, MQ6_CURVE_A * (ratio ** MQ6_CURVE_B))
    ppm_rounded = round(ppm, 1)
    if ppm_rounded >= cfg["gas_crit_ppm"]:
        condition = "critical"
    elif ppm_rounded >= cfg["gas_warn_ppm"]:
        condition = "warning"
    else:
        condition = "normal"

    return {
        "estimated_ppm": ppm_rounded,
        "ppm_calibrated": True,
        "rs_kohm": rs_kohm,
        "mq6_ro_kohm": ro_kohm,
        "mq6_baseline_v": cfg["mq6_baseline_v"],
        "gas_condition": condition,
    }


def recompute_fuel_metrics(
    gross_weight_kg: Any,
    tare_kg: Optional[float],
    rated_capacity_kg: Optional[float],
) -> Optional[Tuple[float, float]]:
    gross = finite_float(gross_weight_kg)
    if gross is None or tare_kg is None or rated_capacity_kg is None or tare_kg < 0 or rated_capacity_kg <= 0:
        return None
    remaining = max(0.0, round(gross - tare_kg, 2))
    pct = round(max(0.0, min(100.0, 100.0 * remaining / rated_capacity_kg)), 1)
    return remaining, pct


def evaluate_swap_stability(
    recent_samples: Iterable[Dict[str, Any]],
    tolerance_kg: float = DEFAULT_STABILITY_TOLERANCE_KG,
    now: Optional[datetime] = None,
    max_age_seconds: int = 30,
    required_count: int = 3,
) -> Dict[str, Any]:
    ref_now = now or datetime.now(timezone.utc)
    if ref_now.tzinfo is None:
        ref_now = ref_now.replace(tzinfo=timezone.utc)

    valid_samples = []
    for sample in recent_samples:
        if not isinstance(sample, dict):
            continue
        if sample.get("weight_valid") is False:
            break
        gross = finite_float(sample.get("gross_weight_kg"))
        sample_at = sample.get("sample_at")
        if gross is None or gross < 0 or not isinstance(sample_at, datetime):
            break
        ts = sample_at.replace(tzinfo=timezone.utc) if sample_at.tzinfo is None else sample_at.astimezone(timezone.utc)
        age_s = (ref_now - ts).total_seconds()
        if age_s > max_age_seconds:
            break
        valid_samples.append({"gross_weight_kg": round(gross, 3), "sample_at": ts.isoformat().replace("+00:00", "Z")})
        if len(valid_samples) >= required_count:
            break

    if len(valid_samples) < required_count:
        return {
            "stable": False,
            "reason": f"Need {required_count} consecutive recent valid scale readings (have {len(valid_samples)})",
            "sample_count": len(valid_samples),
            "spread_kg": None,
            "mean_gross_kg": None,
            "samples": valid_samples,
        }

    weights = [s["gross_weight_kg"] for s in valid_samples]
    spread_kg = round(max(weights) - min(weights), 3)
    mean_gross_kg = round(sum(weights) / len(weights), 2)
    stable = spread_kg <= tolerance_kg
    return {
        "stable": stable,
        "reason": (
            f"Scale stabilized across {required_count} readings (spread {spread_kg:.2f} kg)"
            if stable
            else f"Scale readings still fluctuating (spread {spread_kg:.2f} kg > {tolerance_kg:.2f} kg limit)"
        ),
        "sample_count": len(valid_samples),
        "spread_kg": spread_kg,
        "mean_gross_kg": mean_gross_kg,
        "samples": valid_samples,
    }


def is_lpg_sensor_payload(sensor_data: Any) -> bool:
    """Return True when a telemetry payload belongs to an LPG/environment safety node."""
    if not isinstance(sensor_data, dict) or "state" in sensor_data:
        return False
    return any(
        k in sensor_data
        for k in ("voltage", "gas_voltage_v", "mq6_raw_adc", "lpg_weight_kg", "gross_weight_kg", "lpg_percent")
    )


def _extract_first_float(payload: Dict[str, Any], *keys: str) -> Optional[float]:
    for key in keys:
        if key in payload:
            val = finite_float(payload.get(key))
            if val is not None:
                return val
    return None


def _presence_delta_exceeded(current: Optional[float], previous: Optional[float], threshold: float) -> bool:
    if current is None and previous is None:
        return False
    if (current is None) != (previous is None):
        return True
    assert current is not None and previous is not None
    return abs(current - previous) >= threshold


def update_recent_lpg_samples(
    existing: Any,
    *,
    record_id: str,
    sample_at: datetime,
    sensor_data: Dict[str, Any],
    quality: Dict[str, Any],
    max_samples: int = MAX_PRESENCE_RECENT_SAMPLES,
) -> List[Dict[str, Any]]:
    """Maintain a newest-first capped rolling window of valid LPG stability/calibration readings."""
    if isinstance(existing, str) and existing.strip():
        try:
            parsed_existing = json.loads(existing)
        except ValueError:
            parsed_existing = []
    elif isinstance(existing, list):
        parsed_existing = existing
    else:
        parsed_existing = []

    utc_sample = sample_at.replace(tzinfo=timezone.utc) if sample_at.tzinfo is None else sample_at.astimezone(timezone.utc)
    entry = {
        "record_id": str(record_id),
        "sample_at": utc_sample.isoformat().replace("+00:00", "Z"),
        "gross_weight_kg": finite_float(sensor_data.get("gross_weight_kg")),
        "weight_valid": quality.get("weight_valid") is not False and sensor_data.get("weight_valid") is not False,
        "voltage": _extract_first_float(sensor_data, "voltage", "gas_voltage_v"),
    }

    items: List[Dict[str, Any]] = [entry]
    seen_ids = {entry["record_id"]}
    for item in parsed_existing:
        if not isinstance(item, dict):
            continue
        rid = str(item.get("record_id") or "")
        if rid and rid in seen_ids:
            continue
        if rid:
            seen_ids.add(rid)
        items.append(item)

    items.sort(key=lambda item: (_to_utc_datetime(item.get("sample_at")) or datetime.min.replace(tzinfo=timezone.utc), str(item.get("record_id") or "")), reverse=True)
    return items[: max(1, int(max_samples))]


def parse_recent_lpg_samples(raw: Any, limit: int = MAX_PRESENCE_RECENT_SAMPLES) -> List[Dict[str, Any]]:
    """Parse rolling presence samples into the shape expected by evaluate_swap_stability and calibration."""
    if isinstance(raw, str) and raw.strip():
        try:
            items = json.loads(raw)
        except ValueError:
            return []
    elif isinstance(raw, list):
        items = raw
    else:
        return []
    if not isinstance(items, list):
        return []

    parsed: List[Dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        sample_dt = _to_utc_datetime(item.get("sample_at"))
        if sample_dt is None:
            continue
        parsed.append({
            "record_id": item.get("record_id"),
            "sample_at": sample_dt,
            "recorded_at": sample_dt,
            "gross_weight_kg": finite_float(item.get("gross_weight_kg")),
            "weight_valid": item.get("weight_valid") is not False,
            "voltage": finite_float(item.get("voltage")),
        })
    parsed.sort(key=lambda row: (row["sample_at"], str(row.get("record_id") or "")), reverse=True)
    return parsed[: max(1, int(limit))]


def should_persist_lpg_history(
    sensor_data: Dict[str, Any],
    quality: Dict[str, Any],
    sample_at: datetime,
    *,
    boot_id: Optional[str] = None,
    last_saved_at: Optional[datetime] = None,
    last_saved_boot_id: Optional[str] = None,
    last_saved_payload: Optional[Dict[str, Any]] = None,
    last_saved_quality: Optional[Dict[str, Any]] = None,
    checkpoint_seconds: int = DEFAULT_LPG_HISTORY_CHECKPOINT_SECONDS,
    min_weight_history_seconds: int = DEFAULT_LPG_MIN_WEIGHT_HISTORY_SECONDS,
    weight_deadband_kg: float = DEFAULT_DEADBAND_WEIGHT_KG,
    percent_deadband: float = DEFAULT_DEADBAND_PERCENT,
    voltage_deadband_v: float = DEFAULT_DEADBAND_VOLTAGE_V,
    ppm_deadband: float = DEFAULT_DEADBAND_PPM,
    temp_deadband_c: float = DEFAULT_DEADBAND_TEMP_C,
    humidity_deadband_pct: float = DEFAULT_DEADBAND_HUMIDITY_PCT,
) -> Tuple[bool, str]:
    """Decide whether an LPG sample warrants a durable history row vs deadband suppression."""
    saved_at_utc = _to_utc_datetime(last_saved_at)
    if saved_at_utc is None or not isinstance(last_saved_payload, dict) or not isinstance(last_saved_quality, dict):
        return True, "initial"

    if boot_id and last_saved_boot_id and str(boot_id) != str(last_saved_boot_id):
        return True, "boot_changed"

    curr_gas = str(quality.get("gas_condition") or "").strip().lower()
    prev_gas = str(last_saved_quality.get("gas_condition") or "").strip().lower()
    if curr_gas in GAS_BURST_CONDITIONS or prev_gas in GAS_BURST_CONDITIONS:
        return True, "non_normal_gas"

    state_keys = (
        "operating_mode",
        "maintenance_mode",
        "maintenance_session_kind",
        "gas_condition",
        "ppm_calibrated",
        "weight_valid",
        "temperature_valid",
        "humidity_valid",
    )
    for key in state_keys:
        if quality.get(key) != last_saved_quality.get(key):
            return True, "mode_or_quality_change"

    if quality.get("maintenance_mode") is True and str(quality.get("maintenance_session_kind") or "") == "tank_swap":
        return True, "tank_swap_active"

    if _presence_delta_exceeded(
        finite_float(sensor_data.get("gross_weight_kg")),
        finite_float(last_saved_payload.get("gross_weight_kg")),
        weight_deadband_kg,
    ) or _presence_delta_exceeded(
        finite_float(sensor_data.get("lpg_percent")),
        finite_float(last_saved_payload.get("lpg_percent")),
        percent_deadband,
    ):
        now_utc = _to_utc_datetime(sample_at) or datetime.now(timezone.utc)
        if (now_utc - saved_at_utc).total_seconds() >= max(0, int(min_weight_history_seconds)):
            return True, "weight_change"
        return False, "weight_rate_limited"

    if _presence_delta_exceeded(
        _extract_first_float(sensor_data, "voltage", "gas_voltage_v"),
        _extract_first_float(last_saved_payload, "voltage", "gas_voltage_v"),
        voltage_deadband_v,
    ) or _presence_delta_exceeded(
        finite_float(sensor_data.get("estimated_ppm")),
        finite_float(last_saved_payload.get("estimated_ppm")),
        ppm_deadband,
    ):
        return True, "gas_delta"

    if _presence_delta_exceeded(
        _extract_first_float(sensor_data, "temperature", "temperature_c", "temp_c", "ambient_temp_c"),
        _extract_first_float(last_saved_payload, "temperature", "temperature_c", "temp_c", "ambient_temp_c"),
        temp_deadband_c,
    ) or _presence_delta_exceeded(
        finite_float(sensor_data.get("humidity")),
        finite_float(last_saved_payload.get("humidity")),
        humidity_deadband_pct,
    ):
        now_utc = _to_utc_datetime(sample_at) or datetime.now(timezone.utc)
        if (now_utc - saved_at_utc).total_seconds() >= max(0, int(min_weight_history_seconds)):
            return True, "env_delta"
        return False, "env_rate_limited"

    now_utc = _to_utc_datetime(sample_at) or datetime.now(timezone.utc)
    if (now_utc - saved_at_utc).total_seconds() >= max(60, int(checkpoint_seconds)):
        return True, "checkpoint"

    return False, "deadband_suppressed"


INCIDENT_RULE_VERSION = "edge-hysteresis-v1"
REQUIRED_CONSECUTIVE_SAMPLES = 3
SUSTAINED_GAS_ESCALATION_SECONDS = 60
ACTIVE_GAS_HEARTBEAT_SECONDS = 60
PEAK_PPM_UPDATE_DELTA = 15.0
LPG_LOW_ENTRY_PCT = 15.0
LPG_CRITICAL_ENTRY_PCT = 5.0
LPG_LOW_RECOVERY_PCT = 17.0
LPG_CRITICAL_RECOVERY_PCT = 7.0
HIGH_TEMP_ENTRY_C = 45.0
HIGH_TEMP_RECOVERY_C = 43.0


def _to_utc_datetime(value: Any) -> Optional[datetime]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return None
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
    return None


@dataclass
class ConditionTrackerState:
    gateway_id: str
    source_id: str
    condition_key: str
    active_episode_id: Optional[str] = None
    active_severity: Optional[str] = None
    active_fault_code: Optional[str] = None
    active_fault_name: Optional[str] = None
    pending_state: Optional[str] = None
    pending_count: int = 0
    last_sample_identity: Optional[str] = None
    last_sample_at: Optional[datetime] = None
    revision: int = 0

    @classmethod
    def from_row(cls, row: Dict[str, Any]) -> "ConditionTrackerState":
        return cls(
            gateway_id=str(row["gateway_id"]),
            source_id=str(row["source_id"]),
            condition_key=str(row["condition_key"]),
            active_episode_id=row.get("active_episode_id"),
            active_severity=row.get("active_severity"),
            active_fault_code=row.get("active_fault_code"),
            active_fault_name=row.get("active_fault_name"),
            pending_state=row.get("pending_state"),
            pending_count=int(row.get("pending_count") or 0),
            last_sample_identity=row.get("last_sample_identity"),
            last_sample_at=_to_utc_datetime(row.get("last_sample_at")),
            revision=int(row.get("revision") or 0),
        )


class HysteresisStateTracker:
    """Restart-persistent 3-sample entry/recovery tracker for edge safety & fault conditions."""

    def __init__(self, required_samples: int = REQUIRED_CONSECUTIVE_SAMPLES) -> None:
        self.required_samples = max(1, int(required_samples))
        self._gas_episodes: Dict[Tuple[str, str, str], Dict[str, Any]] = {}

    @staticmethod
    def _is_stale_or_duplicate(state: ConditionTrackerState, sample_identity: str, sample_at: datetime) -> bool:
        if state.last_sample_identity and state.last_sample_identity == sample_identity:
            return True
        if state.last_sample_at is not None and sample_at < state.last_sample_at:
            return True
        return False

    @staticmethod
    def _build_transition(
        state: ConditionTrackerState,
        *,
        domain: str,
        episode_id: str,
        transition_type: str,
        severity: str,
        fault_code: Optional[str],
        fault_name: Optional[str],
        summary: str,
        revision: int,
        evidence: Dict[str, Any],
        occurred_at: datetime,
    ) -> Dict[str, Any]:
        return {
            "transition_id": str(uuid.uuid4()),
            "gateway_id": state.gateway_id,
            "source_id": state.source_id,
            "episode_id": episode_id,
            "domain": domain,
            "condition_key": state.condition_key,
            "transition_type": transition_type,
            "severity": severity,
            "fault_code": fault_code,
            "fault_name": fault_name,
            "summary": summary,
            "rule_version": INCIDENT_RULE_VERSION,
            "revision": revision,
            "evidence": evidence,
            "occurred_at": occurred_at,
        }

    def _apply_hysteresis_target(
        self,
        state: ConditionTrackerState,
        *,
        target: Optional[str],
        domain: str,
        fault_code: Optional[str],
        fault_name: Optional[str],
        summary: str,
        evidence: Dict[str, Any],
        sample_identity: str,
        sample_at: datetime,
    ) -> Tuple[ConditionTrackerState, Optional[Dict[str, Any]]]:
        next_state = ConditionTrackerState(**state.__dict__)
        next_state.last_sample_identity = sample_identity
        next_state.last_sample_at = sample_at

        if target is None or target == next_state.active_severity or (
            next_state.active_episode_id is None and target == "normal"
        ):
            next_state.pending_state = None
            next_state.pending_count = 0
            return next_state, None

        if next_state.pending_state == target:
            next_state.pending_count += 1
        else:
            next_state.pending_state = target
            next_state.pending_count = 1

        if next_state.pending_count < self.required_samples:
            return next_state, None

        next_state.pending_state = None
        next_state.pending_count = 0

        if target == "normal":
            episode_id = next_state.active_episode_id
            prev_severity = next_state.active_severity or "warning"
            prev_fault_code = next_state.active_fault_code
            prev_fault_name = next_state.active_fault_name
            next_state.revision += 1
            next_state.active_episode_id = None
            next_state.active_severity = None
            next_state.active_fault_code = None
            next_state.active_fault_name = None
            if not episode_id:
                return next_state, None
            return next_state, self._build_transition(
                next_state,
                domain=domain,
                episode_id=episode_id,
                transition_type="cleared",
                severity=prev_severity,
                fault_code=prev_fault_code,
                fault_name=prev_fault_name,
                summary=summary,
                revision=next_state.revision,
                evidence=evidence,
                occurred_at=sample_at,
            )

        if next_state.active_episode_id is None:
            episode_id = str(uuid.uuid4())
            transition_type = "opened"
            next_state.revision = 1
        else:
            episode_id = next_state.active_episode_id
            transition_type = "escalated" if (
                next_state.active_severity == "warning" and target == "critical"
            ) else "updated"
            next_state.revision += 1

        next_state.active_episode_id = episode_id
        next_state.active_severity = target
        next_state.active_fault_code = fault_code
        next_state.active_fault_name = fault_name

        return next_state, self._build_transition(
            next_state,
            domain=domain,
            episode_id=episode_id,
            transition_type=transition_type,
            severity=target,
            fault_code=fault_code,
            fault_name=fault_name,
            summary=summary,
            revision=next_state.revision,
            evidence=evidence,
            occurred_at=sample_at,
        )

    def evaluate_lpg_fuel(
        self,
        state: ConditionTrackerState,
        *,
        lpg_percent: Any,
        weight_valid: bool,
        maintenance_mode: bool,
        sample_identity: str,
        sample_at: datetime,
        lpg_weight_kg: Any = None,
        node_config: Optional[Dict[str, Any]] = None,
    ) -> Tuple[ConditionTrackerState, Optional[Dict[str, Any]]]:
        ts = _to_utc_datetime(sample_at) or datetime.now(timezone.utc)
        if maintenance_mode or self._is_stale_or_duplicate(state, sample_identity, ts):
            return state, None

        pct = finite_float(lpg_percent)
        weight_val = finite_float(lpg_weight_kg)
        cfg = node_config or {}
        warn_kg = finite_float(cfg.get("low_lpg_warn_kg"))
        crit_kg = finite_float(cfg.get("low_lpg_crit_kg"))
        use_weight_thresholds = (warn_kg is not None and warn_kg > 0) or (crit_kg is not None and crit_kg >= 0)

        invalid_weight_reading = (
            (not weight_valid)
            or (weight_val is None or weight_val < 0.0 if use_weight_thresholds else (pct is None or pct < 0.0 or pct > 100.0))
        )
        if invalid_weight_reading:
            next_state = ConditionTrackerState(**state.__dict__)
            next_state.pending_state = None
            next_state.pending_count = 0
            next_state.last_sample_identity = sample_identity
            next_state.last_sample_at = ts
            return next_state, None

        active = state.active_severity
        target: Optional[str] = None
        fault_code: Optional[str] = None

        if use_weight_thresholds:
            assert weight_val is not None
            summary = f"LPG reserve stabilized at {weight_val:.2f} kg"
            hyst_kg = 0.2
            if active is None:
                if crit_kg is not None and weight_val <= crit_kg:
                    target, fault_code = "critical", "LPG_CRITICAL"
                    summary = f"LPG reserve dropped to {weight_val:.2f} kg (<= {crit_kg:.2f} kg critical threshold)"
                elif warn_kg is not None and weight_val <= warn_kg:
                    target, fault_code = "warning", "LPG_LOW"
                    summary = f"LPG reserve fell to {weight_val:.2f} kg (<= {warn_kg:.2f} kg warning threshold)"
            elif active == "warning":
                if crit_kg is not None and weight_val <= crit_kg:
                    target, fault_code = "critical", "LPG_CRITICAL"
                    summary = f"LPG reserve escalated to critical at {weight_val:.2f} kg"
                elif warn_kg is not None and weight_val >= warn_kg + hyst_kg:
                    target = "normal"
                    summary = f"LPG reserve recovered to {weight_val:.2f} kg"
            elif active == "critical":
                if warn_kg is not None and weight_val >= warn_kg + hyst_kg:
                    target = "normal"
                    summary = f"LPG reserve recovered to {weight_val:.2f} kg"
                elif crit_kg is not None and weight_val >= crit_kg + hyst_kg:
                    if warn_kg is not None and weight_val <= warn_kg:
                        target, fault_code = "warning", "LPG_LOW"
                        summary = f"LPG critical reserve cleared to warning at {weight_val:.2f} kg"
                    elif warn_kg is None:
                        target = "normal"
                        summary = f"LPG reserve recovered to {weight_val:.2f} kg"
        else:
            assert pct is not None
            summary = f"LPG reserve stabilized at {pct:.1f}%"
            if active is None:
                if pct < LPG_CRITICAL_ENTRY_PCT:
                    target, fault_code = "critical", "LPG_CRITICAL"
                    summary = f"LPG reserve dropped to {pct:.1f}% (< 5% critical threshold)"
                elif pct < LPG_LOW_ENTRY_PCT:
                    target, fault_code = "warning", "LPG_LOW"
                    summary = f"LPG reserve fell to {pct:.1f}% (< 15% warning threshold)"
            elif active == "warning":
                if pct < LPG_CRITICAL_ENTRY_PCT:
                    target, fault_code = "critical", "LPG_CRITICAL"
                    summary = f"LPG reserve escalated to critical at {pct:.1f}%"
                elif pct >= LPG_LOW_RECOVERY_PCT:
                    target = "normal"
                    summary = f"LPG reserve recovered to {pct:.1f}% (>= 17%)"
            elif active == "critical":
                if pct >= LPG_LOW_RECOVERY_PCT:
                    target = "normal"
                    summary = f"LPG reserve recovered to {pct:.1f}% (>= 17%)"
                elif pct >= LPG_CRITICAL_RECOVERY_PCT:
                    target, fault_code = "warning", "LPG_LOW"
                    summary = f"LPG critical reserve cleared to warning at {pct:.1f}%"

        return self._apply_hysteresis_target(
            state,
            target=target,
            domain="lpg",
            fault_code=fault_code,
            fault_name=None,
            summary=summary,
            evidence={"lpg_percent": pct, "lpg_weight_kg": weight_val, "weight_valid": weight_valid},
            sample_identity=sample_identity,
            sample_at=ts,
        )

    def _clear_legacy_non_incident_episode(
        self,
        state: ConditionTrackerState,
        *,
        sample_identity: str,
        sample_at: datetime,
        default_fault_code: str,
        summary: str,
        policy: str,
    ) -> Tuple[ConditionTrackerState, Optional[Dict[str, Any]]]:
        """Clear any prior active episode when a condition is reclassified as notification-only."""
        ts = _to_utc_datetime(sample_at) or datetime.now(timezone.utc)
        if state.active_episode_id is None:
            return state, None
        if self._is_stale_or_duplicate(state, sample_identity, ts):
            return state, None

        next_state = ConditionTrackerState(**state.__dict__)
        episode_id = state.active_episode_id
        prev_sev = state.active_severity or "warning"
        prev_code = state.active_fault_code or default_fault_code
        next_state.pending_state = None
        next_state.pending_count = 0
        next_state.last_sample_identity = sample_identity
        next_state.last_sample_at = ts
        next_state.revision += 1
        next_state.active_episode_id = None
        next_state.active_severity = None
        next_state.active_fault_code = None
        next_state.active_fault_name = None
        return next_state, self._build_transition(
            next_state,
            domain="lpg",
            episode_id=episode_id,
            transition_type="cleared",
            severity=prev_sev,
            fault_code=prev_code,
            fault_name=None,
            summary=summary,
            revision=next_state.revision,
            evidence={"policy": policy},
            occurred_at=ts,
        )

    def clear_legacy_lpg_fuel_episode(
        self,
        state: ConditionTrackerState,
        *,
        sample_identity: str,
        sample_at: datetime,
    ) -> Tuple[ConditionTrackerState, Optional[Dict[str, Any]]]:
        """Clear any prior lpg_fuel episode without opening low-fuel incidents (low fuel is a reminder)."""
        return self._clear_legacy_non_incident_episode(
            state,
            sample_identity=sample_identity,
            sample_at=sample_at,
            default_fault_code="LPG_LOW",
            summary="Low fuel level tracked as reminder rather than incident",
            policy="low_fuel_reminder_only",
        )

    def clear_legacy_scale_fault_episode(
        self,
        state: ConditionTrackerState,
        *,
        sample_identity: str,
        sample_at: datetime,
    ) -> Tuple[ConditionTrackerState, Optional[Dict[str, Any]]]:
        """Clear any prior lpg_scale_fault episode without opening cloud incidents (scale fault is notification-only)."""
        return self._clear_legacy_non_incident_episode(
            state,
            sample_identity=sample_identity,
            sample_at=sample_at,
            default_fault_code="SCALE_FAULT",
            summary="Scale fault tracked as operator notification rather than incident",
            policy="scale_fault_notification_only",
        )

    def evaluate_gas_concentration(
        self,
        state: ConditionTrackerState,
        *,
        gas_info: Dict[str, Any],
        node_config: Optional[Dict[str, Any]],
        sample_identity: str,
        sample_at: datetime,
        maintenance_mode: bool = False,
    ) -> Tuple[ConditionTrackerState, Optional[Dict[str, Any]]]:
        ts = _to_utc_datetime(sample_at) or datetime.now(timezone.utc)
        if maintenance_mode or self._is_stale_or_duplicate(state, sample_identity, ts):
            return state, None

        condition = str(gas_info.get("gas_condition") or "")
        ppm = finite_float(gas_info.get("estimated_ppm"))
        if condition not in ("normal", "warning", "critical"):
            next_state = ConditionTrackerState(**state.__dict__)
            next_state.pending_state = None
            next_state.pending_count = 0
            next_state.last_sample_identity = sample_identity
            next_state.last_sample_at = ts
            return next_state, None

        cfg = normalize_node_config(node_config)
        warn_recover = round(cfg["gas_warn_ppm"] * 0.85, 2)
        crit_recover = round(cfg["gas_crit_ppm"] * 0.85, 2)
        active = state.active_severity
        target: Optional[str] = None
        fault_code: Optional[str] = None
        ppm_text = f"{ppm:.1f} ppm" if ppm is not None else condition
        summary = f"Gas reading stabilized ({ppm_text})"

        meta: Optional[Dict[str, Any]] = None
        ep_key: Optional[Tuple[str, str, str]] = None
        duration_seconds = 0
        peak_ppm = ppm if ppm is not None else 0.0
        is_sustained = False

        if state.active_episode_id is not None:
            ep_key = (state.gateway_id, state.source_id, state.active_episode_id)
            meta = self._gas_episodes.get(ep_key)
            if meta is None:
                fallback_start = state.last_sample_at or ts
                meta = {
                    "started_at": fallback_start,
                    "last_reported_at": fallback_start,
                    "peak_ppm": peak_ppm,
                    "reported_peak_ppm": peak_ppm,
                }
                self._gas_episodes[ep_key] = meta
            if ppm is not None and ppm > meta["peak_ppm"]:
                meta["peak_ppm"] = ppm
            peak_ppm = float(meta["peak_ppm"])
            duration_seconds = max(0, int(round((ts - meta["started_at"]).total_seconds())))
            is_sustained = duration_seconds >= SUSTAINED_GAS_ESCALATION_SECONDS

        if active is None:
            if condition == "critical":
                target, fault_code = "critical", "GAS_CRITICAL"
                summary = f"Critical LPG gas detected in cylinder room ({ppm_text}) — fire/explosion hazard"
            elif condition == "warning":
                target, fault_code = "warning", "GAS_WARNING"
                summary = f"Elevated LPG gas detected ({ppm_text})"
        elif active == "warning":
            if condition == "critical":
                target, fault_code = "critical", "GAS_CRITICAL"
                summary = f"LPG gas escalated to critical in cylinder room ({ppm_text}) — fire/explosion hazard"
            elif condition == "warning" and is_sustained:
                # Sustained elevated PPM >= 60s inside enclosed LPG room upgrades episode immediately to Critical
                next_state = ConditionTrackerState(**state.__dict__)
                next_state.pending_state = None
                next_state.pending_count = 0
                next_state.last_sample_identity = sample_identity
                next_state.last_sample_at = ts
                next_state.active_severity = "critical"
                next_state.active_fault_code = "GAS_CRITICAL"
                next_state.revision += 1
                if meta is not None:
                    meta["last_reported_at"] = ts
                    meta["reported_peak_ppm"] = peak_ppm
                return next_state, self._build_transition(
                    next_state,
                    domain="lpg",
                    episode_id=str(state.active_episode_id),
                    transition_type="escalated",
                    severity="critical",
                    fault_code="GAS_CRITICAL",
                    fault_name=None,
                    summary=(
                        f"Sustained LPG gas leak in cylinder room ({ppm_text}, "
                        f"peak {peak_ppm:.1f} ppm over {duration_seconds}s) — fire/explosion hazard"
                    ),
                    revision=next_state.revision,
                    evidence={
                        "gas_condition": condition,
                        "estimated_ppm": ppm,
                        "peak_ppm": round(peak_ppm, 1),
                        "duration_seconds": duration_seconds,
                        "sustained": True,
                        "gas_warn_ppm": cfg["gas_warn_ppm"],
                        "gas_crit_ppm": cfg["gas_crit_ppm"],
                    },
                    occurred_at=ts,
                )
            elif condition == "normal" and (ppm is None or ppm <= warn_recover):
                target = "normal"
                summary = (
                    f"Elevated LPG gas burst subsided below danger threshold "
                    f"({ppm_text}, peak {peak_ppm:.1f} ppm, lasted {duration_seconds}s)"
                )
        elif active == "critical":
            if condition == "normal" and (ppm is None or ppm <= warn_recover):
                target = "normal"
                summary = (
                    f"LPG gas alert cleared below danger threshold "
                    f"({ppm_text}, peak {peak_ppm:.1f} ppm, lasted {duration_seconds}s)"
                )
            elif not is_sustained and condition == "warning" and (ppm is None or ppm <= crit_recover):
                target, fault_code = "warning", "GAS_WARNING"
                summary = f"Critical gas alert eased to warning ({ppm_text})"

        evidence_payload: Dict[str, Any] = {
            "gas_condition": condition,
            "estimated_ppm": ppm,
            "peak_ppm": round(peak_ppm, 1) if peak_ppm > 0 or ppm is not None else None,
            "duration_seconds": duration_seconds,
            "sustained": is_sustained,
            "gas_warn_ppm": cfg["gas_warn_ppm"],
            "gas_crit_ppm": cfg["gas_crit_ppm"],
        }

        next_state, transition = self._apply_hysteresis_target(
            state,
            target=target,
            domain="lpg",
            fault_code=fault_code,
            fault_name=None,
            summary=summary,
            evidence=evidence_payload,
            sample_identity=sample_identity,
            sample_at=ts,
        )

        if transition is not None:
            t_type = transition["transition_type"]
            t_ep = str(transition["episode_id"])
            t_key = (state.gateway_id, state.source_id, t_ep)
            if t_type == "opened":
                init_peak = ppm if ppm is not None else 0.0
                self._gas_episodes[t_key] = {
                    "started_at": ts,
                    "last_reported_at": ts,
                    "peak_ppm": init_peak,
                    "reported_peak_ppm": init_peak,
                }
            elif t_type == "cleared":
                self._gas_episodes.pop(t_key, None)
            elif meta is not None:
                meta["last_reported_at"] = ts
                meta["reported_peak_ppm"] = peak_ppm
            return next_state, transition

        # Live heartbeat / peak-jump update while elevated gas remains active
        if (
            next_state.active_episode_id is not None
            and meta is not None
            and condition in ("warning", "critical")
        ):
            since_report = (ts - meta["last_reported_at"]).total_seconds()
            peak_jumped = ppm is not None and ppm >= float(meta["reported_peak_ppm"]) + PEAK_PPM_UPDATE_DELTA
            if since_report >= ACTIVE_GAS_HEARTBEAT_SECONDS or peak_jumped:
                next_state.revision += 1
                meta["last_reported_at"] = ts
                meta["reported_peak_ppm"] = peak_ppm
                active_sev = next_state.active_severity or "critical"
                active_code = next_state.active_fault_code or (
                    "GAS_CRITICAL" if active_sev == "critical" else "GAS_WARNING"
                )
                dur_mins = max(1, round(duration_seconds / 60))
                live_summary = (
                    f"Sustained LPG gas leak active in cylinder room ({ppm_text}, "
                    f"peak {peak_ppm:.1f} ppm, ongoing {dur_mins} min) — fire/explosion hazard"
                    if active_sev == "critical" or is_sustained
                    else f"Elevated LPG gas active ({ppm_text}, peak {peak_ppm:.1f} ppm)"
                )
                return next_state, self._build_transition(
                    next_state,
                    domain="lpg",
                    episode_id=str(next_state.active_episode_id),
                    transition_type="updated",
                    severity=active_sev,
                    fault_code=active_code,
                    fault_name=None,
                    summary=live_summary,
                    revision=next_state.revision,
                    evidence=evidence_payload,
                    occurred_at=ts,
                )

        return next_state, None

    def evaluate_high_temperature(
        self,
        state: ConditionTrackerState,
        *,
        temperature_c: Any,
        sample_identity: str,
        sample_at: datetime,
        maintenance_mode: bool = False,
    ) -> Tuple[ConditionTrackerState, Optional[Dict[str, Any]]]:
        ts = _to_utc_datetime(sample_at) or datetime.now(timezone.utc)
        if maintenance_mode or self._is_stale_or_duplicate(state, sample_identity, ts):
            return state, None

        temp = finite_float(temperature_c)
        if temp is None or temp < -40.0 or temp > 125.0:
            next_state = ConditionTrackerState(**state.__dict__)
            next_state.pending_state = None
            next_state.pending_count = 0
            next_state.last_sample_identity = sample_identity
            next_state.last_sample_at = ts
            return next_state, None

        active = state.active_severity
        target: Optional[str] = None
        fault_code: Optional[str] = None
        summary = f"Enclosure temperature normalized at {temp:.1f} C"

        if active is None and temp > HIGH_TEMP_ENTRY_C:
            target, fault_code = "warning", "HIGH_TEMPERATURE"
            summary = f"Ambient enclosure temperature {temp:.1f} C exceeded {HIGH_TEMP_ENTRY_C:.0f} C"
        elif active is not None and temp < HIGH_TEMP_RECOVERY_C:
            target = "normal"
            summary = f"Ambient enclosure temperature recovered to {temp:.1f} C (< {HIGH_TEMP_RECOVERY_C:.0f} C)"

        return self._apply_hysteresis_target(
            state,
            target=target,
            domain="lpg",
            fault_code=fault_code,
            fault_name=None,
            summary=summary,
            evidence={"temperature_c": round(temp, 2)},
            sample_identity=sample_identity,
            sample_at=ts,
        )

    @staticmethod
    def is_scale_reading_fault(gross_weight_kg: Any, weight_valid: bool) -> bool:
        """Return True when the HX711 reading is invalid, missing, or negative (< -0.20 kg)."""
        gross = finite_float(gross_weight_kg)
        return (not weight_valid) or (gross is None) or (gross < -0.20)

    def evaluate_scale_health(
        self,
        state: ConditionTrackerState,
        *,
        gross_weight_kg: Any,
        weight_valid: bool,
        sample_identity: str,
        sample_at: datetime,
        maintenance_mode: bool = False,
    ) -> Tuple[ConditionTrackerState, Optional[Dict[str, Any]]]:
        """Detect invalid HX711 scale readings or corrupted negative tare offsets."""
        ts = _to_utc_datetime(sample_at) or datetime.now(timezone.utc)
        if maintenance_mode or self._is_stale_or_duplicate(state, sample_identity, ts):
            return state, None

        gross = finite_float(gross_weight_kg)
        is_fault = self.is_scale_reading_fault(gross, weight_valid)
        active = state.active_severity
        target: Optional[str] = None
        fault_code: Optional[str] = None
        summary = (
            f"Scale reading normalized at {gross:.2f} kg"
            if gross is not None
            else "Scale reading normalized"
        )

        if active is None and is_fault:
            target, fault_code = "warning", "SCALE_FAULT"
            if gross is not None and gross < -0.20:
                summary = f"Scale reported invalid negative gross weight ({gross:.2f} kg); check tare or load cell"
            else:
                summary = "HX711 scale failed to report a valid weight reading"
        elif active is not None and not is_fault and gross >= -0.05:
            target = "normal"

        return self._apply_hysteresis_target(
            state,
            target=target,
            domain="lpg",
            fault_code=fault_code,
            fault_name=None,
            summary=summary,
            evidence={
                "gross_weight_kg": round(gross, 3) if gross is not None else None,
                "weight_valid": bool(weight_valid),
            },
            sample_identity=sample_identity,
            sample_at=ts,
        )

    def evaluate_machine_fault(
        self,
        state: ConditionTrackerState,
        *,
        machine_state: str,
        fault_code: Optional[str],
        fault_name: Optional[str],
        sample_identity: str,
        sample_at: datetime,
    ) -> Tuple[ConditionTrackerState, Optional[Dict[str, Any]]]:
        """Track immediate latched machine fault episodes (ERROR -> open/update, non-ERROR -> cleared)."""
        ts = _to_utc_datetime(sample_at) or datetime.now(timezone.utc)
        if self._is_stale_or_duplicate(state, sample_identity, ts):
            return state, None

        next_state = ConditionTrackerState(**state.__dict__)
        next_state.pending_state = None
        next_state.pending_count = 0
        next_state.last_sample_identity = sample_identity
        next_state.last_sample_at = ts

        normalized_state = str(machine_state or "").strip().lower()
        clean_code = str(fault_code).strip()[:64] if fault_code else None
        clean_name = str(fault_name).strip()[:120] if fault_name else None

        if normalized_state == "error":
            resolved_code = clean_code or "ERR"
            if next_state.active_episode_id is None:
                episode_id = str(uuid.uuid4())
                next_state.active_episode_id = episode_id
                next_state.active_severity = "critical"
                next_state.active_fault_code = resolved_code
                next_state.active_fault_name = clean_name
                next_state.revision = 1
                label = f"{resolved_code} — {clean_name}" if clean_name else resolved_code
                return next_state, self._build_transition(
                    next_state,
                    domain="machine",
                    episode_id=episode_id,
                    transition_type="opened",
                    severity="critical",
                    fault_code=resolved_code,
                    fault_name=clean_name,
                    summary=f"Machine fault active: {label}",
                    revision=1,
                    evidence={"state": "error", "fault_code": resolved_code, "fault_name": clean_name},
                    occurred_at=ts,
                )
            if resolved_code != next_state.active_fault_code:
                next_state.active_fault_code = resolved_code
                next_state.active_fault_name = clean_name
                next_state.revision += 1
                label = f"{resolved_code} — {clean_name}" if clean_name else resolved_code
                return next_state, self._build_transition(
                    next_state,
                    domain="machine",
                    episode_id=next_state.active_episode_id,
                    transition_type="updated",
                    severity="critical",
                    fault_code=resolved_code,
                    fault_name=clean_name,
                    summary=f"Machine fault updated to {label}",
                    revision=next_state.revision,
                    evidence={"state": "error", "fault_code": resolved_code, "fault_name": clean_name},
                    occurred_at=ts,
                )
            return next_state, None

        if normalized_state in ("idle", "running", "paused") and next_state.active_episode_id is not None:
            episode_id = next_state.active_episode_id
            prev_code = next_state.active_fault_code
            prev_name = next_state.active_fault_name
            next_state.revision += 1
            next_state.active_episode_id = None
            next_state.active_severity = None
            next_state.active_fault_code = None
            next_state.active_fault_name = None
            return next_state, self._build_transition(
                next_state,
                domain="machine",
                episode_id=episode_id,
                transition_type="cleared",
                severity="critical",
                fault_code=prev_code,
                fault_name=prev_name,
                summary=f"Machine returned to {normalized_state}",
                revision=next_state.revision,
                evidence={"state": normalized_state, "cleared_fault_code": prev_code},
                occurred_at=ts,
            )

        return next_state, None
