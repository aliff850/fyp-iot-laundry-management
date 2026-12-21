"""
SpinSense Pi 5 Local MQTT Ingestion Worker
Adheres to PRD §5.2 MQTT Boundary, §6.2 Telemetry Ingestion, and
Branch Gateway and Device Onboarding Plan (docs/GATEWAY_DEVICE_ONBOARDING_PLAN.md).
"""

import json
import logging
import math
import os
import re
import signal
import sys
import time
import uuid
from decimal import Decimal, InvalidOperation
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from typing import Any, Dict, Optional, Tuple

try:
    import paho.mqtt.client as mqtt
except ImportError:
    mqtt = None

try:
    import pymysql
    from pymysql.cursors import DictCursor
except ImportError:
    pymysql = None
    DictCursor = None

# Add parent directory to path to allow importing gateway_config
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
try:
    import gateway_config
except ImportError:
    from pi5 import gateway_config
try:
    import lpg_interpreter
except ImportError:
    from pi5 import lpg_interpreter

# --- Logging Configuration ---
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] (%(process)d) %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger("spinsense.ingest")

# --- Environment & Configuration ---
DB_HOST = os.getenv("SPINSENSE_DB_HOST", "localhost")
DB_USER = os.getenv("SPINSENSE_DB_USER", "edge_user")
DB_PASSWORD = os.getenv("SPINSENSE_DB_PASSWORD", "")
DB_NAME = os.getenv("SPINSENSE_DB_NAME", "edge_iot")

MQTT_BROKER = os.getenv("MQTT_BROKER", "localhost")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))
MQTT_KEEPALIVE = int(os.getenv("MQTT_KEEPALIVE", "60"))
MQTT_USERNAME = os.getenv("MQTT_USERNAME", "")
MQTT_PASSWORD = os.getenv("MQTT_PASSWORD", "")

# Backward-compatible legacy topic for current ESP32 firmware
TOPIC_LEGACY = "nodes/telemetry"


class EdgeIngestionWorker:
    def __init__(self):
        self.connection: Optional[pymysql.Connection] = None
        self.state_connection: Optional[pymysql.Connection] = None
        self.running = True
        self.gateway_id: Optional[str] = None
        self.branch_id: Optional[str] = None
        self.is_active = False
        self._subscribed_local = False
        self._subscribed_branch: Optional[str] = None
        self._pending_source_kind_hint: Optional[str] = None
        self.hysteresis_tracker = lpg_interpreter.HysteresisStateTracker()
        self._last_lpg_mode_by_source: Dict[str, Tuple[Any, ...]] = {}
        self._last_lpg_boot_id_by_source: Dict[str, Any] = {}

        # Setup MQTT Client
        if mqtt is not None:
            try:
                self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
            except AttributeError:
                self.client = mqtt.Client()  # Fallback for older paho-mqtt 1.x
            self.client.on_connect = self.on_connect
            self.client.on_disconnect = self.on_disconnect
            self.client.on_message = self.on_message
            if MQTT_USERNAME and MQTT_PASSWORD:
                self.client.username_pw_set(MQTT_USERNAME, MQTT_PASSWORD)
        else:
            self.client = None

    @staticmethod
    def _connect_db(autocommit: bool) -> Any:
        if pymysql is None:
            raise RuntimeError("pymysql is required for database connectivity. Please run: pip install pymysql")
        return pymysql.connect(
            host=DB_HOST,
            user=DB_USER,
            password=DB_PASSWORD,
            database=DB_NAME,
            autocommit=autocommit,
            cursorclass=DictCursor,
            connect_timeout=5,
            init_command="SET time_zone = '+00:00'",
        )

    def get_db_connection(self) -> Any:
        if self.connection is not None and getattr(self.connection, "open", True):
            if hasattr(self.connection, "ping"):
                self.connection.ping(reconnect=True)
            return self.connection
        self.connection = self._connect_db(autocommit=False)
        return self.connection

    def get_state_db_connection(self) -> Any:
        """Use a separate autocommit connection so pairing changes become visible."""
        if self.state_connection is not None and getattr(self.state_connection, "open", True):
            self.state_connection.ping(reconnect=True)
            return self.state_connection
        self.state_connection = self._connect_db(autocommit=True)
        return self.state_connection

    def refresh_gateway_state(self):
        """Refreshes local gateway identity and cloud pairing state from MariaDB."""
        try:
            conn = self.get_state_db_connection()
            credentials = gateway_config.get_stored_gateway_credentials()
            if credentials:
                state = gateway_config.load_gateway_db_state(conn, credentials[0])
                if not state.get("gateway_id"):
                    state = gateway_config.ensure_local_gateway_binding(conn)
            else:
                state = gateway_config.ensure_local_gateway_binding(conn)
            self.gateway_id = state.get("gateway_id")
            self.branch_id = state.get("branch_id")
            gw_status = state.get("status", "unpaired")
            self.is_active = (gw_status == "active")
            # Revoking cloud uplink must never disconnect local ESP32s or machines from the Pi 5.
            local_allowed = bool(self.gateway_id)
            if self.client and self._subscribed_branch and (
                not self.is_active or self._subscribed_branch != self.branch_id
            ):
                self.client.unsubscribe(f"branches/{self._subscribed_branch}/devices/+/telemetry")
                self.client.unsubscribe(f"branches/{self._subscribed_branch}/devices/+/cycle-events")
                self.client.unsubscribe(f"branches/{self._subscribed_branch}/devices/+/presence")
                self._subscribed_branch = None
            if self.client and self._subscribed_local and not local_allowed:
                self.client.unsubscribe("local/devices/+/telemetry")
                self.client.unsubscribe("local/devices/+/cycle-events")
                self.client.unsubscribe("local/devices/+/presence")
                self._subscribed_local = False
            if self.client and local_allowed and not self._subscribed_local:
                self.client.subscribe("local/devices/+/telemetry", qos=1)
                self.client.subscribe("local/devices/+/cycle-events", qos=1)
                self.client.subscribe("local/devices/+/presence", qos=0)
                self._subscribed_local = True
            if self.client and self.is_active and self.branch_id and self._subscribed_branch != self.branch_id:
                self.client.subscribe(f"branches/{self.branch_id}/devices/+/telemetry", qos=1)
                self.client.subscribe(f"branches/{self.branch_id}/devices/+/cycle-events", qos=1)
                self.client.subscribe(f"branches/{self.branch_id}/devices/+/presence", qos=0)
                self._subscribed_branch = self.branch_id
        except Exception as e:
            self.gateway_id = None
            self.branch_id = None
            self.is_active = False
            if self.state_connection is not None:
                self.state_connection.close()
                self.state_connection = None
            logger.warning("Could not query gateway state from local database: %s", e)

    def on_connect(self, client, userdata, flags, rc, properties=None):
        if rc == 0:
            logger.info("Connected to local Mosquitto broker (%s:%d).", MQTT_BROKER, MQTT_PORT)
            client.subscribe(TOPIC_LEGACY, qos=1)
            self._subscribed_local = False
            self._subscribed_branch = None
            # The main loop refreshes state on its own DB connection. MQTT
            # callbacks must not share that connection across threads.
        else:
            logger.error("Failed to connect to Mosquitto broker, return code: %s", rc)

    def on_disconnect(self, client, userdata, rc, properties=None, *args):
        if rc != 0:
            logger.warning("Unexpected disconnection from Mosquitto broker (rc=%s). Reconnecting...", rc)

    def parse_device_topic(self, topic: str, expected_kind: str) -> Optional[str]:
        """Extracts source_id from branch-agnostic local/devices/{source_id}/{kind} or legacy branches/{b}/devices/{source_id}/{kind}."""
        parts = topic.split("/")
        if len(parts) == 4 and parts[0] == "local" and parts[1] == "devices" and parts[2] and parts[3] == expected_kind:
            return parts[2]
        if (
            len(parts) == 5
            and parts[0] == "branches"
            and parts[1] == self.branch_id
            and parts[2] == "devices"
            and parts[3]
            and parts[4] == expected_kind
        ):
            return parts[3]
        return None

    def parse_topic_device(self, topic: str) -> Optional[str]:
        """Extracts device_id from local/devices/{source_id}/telemetry or legacy branches/{b}/devices/{source_id}/telemetry."""
        return self.parse_device_topic(topic, "telemetry")

    def _publish_telemetry_ack(self, client: Any, source_id: str, boot_id: Any, sequence: Any) -> None:
        """Publish telemetry ACKs to both local/devices and legacy branch-scoped topics."""
        if client is None or not source_id or not boot_id or sequence is None:
            return
        ack_payload = json.dumps({"boot_id": boot_id, "sequence": sequence})
        client.publish(f"local/devices/{source_id}/telemetry-acks", ack_payload, qos=1)
        if self.branch_id:
            client.publish(
                f"branches/{self.branch_id}/devices/{source_id}/telemetry-acks",
                ack_payload,
                qos=1,
            )

    @staticmethod
    def parse_to_sql_datetime(val: Any) -> str:
        """Converts incoming timestamps to standard MariaDB DATETIME format."""
        if not val:
            dt = datetime.now(timezone.utc)
        elif isinstance(val, (int, float)):
            try:
                dt = datetime.fromtimestamp(val, tz=timezone.utc)
            except (ValueError, OverflowError, OSError):
                dt = datetime.now(timezone.utc)
        elif isinstance(val, str):
            try:
                clean_str = val.replace("Z", "+00:00")
                dt = datetime.fromisoformat(clean_str)
                if dt.tzinfo is not None:
                    dt = dt.astimezone(timezone.utc)
                else:
                    dt = dt.replace(tzinfo=timezone.utc)
            except (ValueError, OverflowError):
                dt = datetime.now(timezone.utc)
        elif isinstance(val, datetime):
            dt = val.astimezone(timezone.utc) if val.tzinfo is not None else val.replace(tzinfo=timezone.utc)
        else:
            dt = datetime.now(timezone.utc)

        return dt.strftime("%Y-%m-%d %H:%M:%S.%f")

    @staticmethod
    def source_time_quality(val: Any) -> str:
        if val is None or val == "":
            return "gateway_receipt_only"
        try:
            if isinstance(val, (int, float)) and math.isfinite(val):
                datetime.fromtimestamp(val, tz=timezone.utc)
                return "device_reported"
            if isinstance(val, str):
                parsed = datetime.fromisoformat(val.replace("Z", "+00:00"))
                return "device_reported" if parsed.tzinfo else "assumed_utc"
            if isinstance(val, datetime):
                return "device_reported" if val.tzinfo else "assumed_utc"
        except (ValueError, OverflowError, OSError):
            pass
        return "invalid_source_time"

    def ensure_device_registered_or_discovered(
        self,
        conn,
        source_id: str,
        sample_data: Dict[str, Any],
        source_kind_hint: Optional[str] = None,
    ):
        """Checks if device is approved; if unknown, inserts candidate into device_discoveries."""
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT source_id, status FROM device_registry WHERE gateway_id=%s AND source_id=%s",
                (self.gateway_id, source_id),
            )
            reg = cursor.fetchone()
            if reg:
                reg_status = str(reg.get("status") or "active").lower()
                if reg_status in ("active", "maintenance"):
                    return True
                # Retired devices stay suppressed from Uncommissioned Devices until explicitly re-commissioned.
                cursor.execute(
                    "UPDATE device_discoveries SET last_seen_at = CURRENT_TIMESTAMP WHERE gateway_id=%s AND source_id=%s",
                    (self.gateway_id, source_id),
                )
                return False

            is_lpg = any(k in sample_data for k in ("lpg_weight_kg", "gross_weight_kg", "voltage", "mq6_raw_adc"))
            raw_category = str(sample_data.get("category") or "").strip().lower()
            if is_lpg:
                proposed_type = "lpg_edge_node"
            elif raw_category in ("washer", "dryer", "washer_dryer"):
                proposed_type = raw_category
            else:
                proposed_type = "washer"

            if source_kind_hint is None:
                source_kind_hint = getattr(self, "_pending_source_kind_hint", None)
            if source_kind_hint in ("physical", "simulated", "vendor"):
                resolved_kind_hint = source_kind_hint
            elif sample_data.get("simulation") is True:
                resolved_kind_hint = "simulated"
            elif proposed_type == "lpg_edge_node":
                resolved_kind_hint = "physical"
            else:
                resolved_kind_hint = "simulated"

            quality_info = json.dumps({
                "sample_keys": list(sample_data.keys()),
                "rssi": sample_data.get("rssi"),
                "source_kind_hint": resolved_kind_hint,
            })

            cursor.execute(
                "SELECT candidate_id, decision FROM device_discoveries WHERE gateway_id=%s AND source_id=%s",
                (self.gateway_id, source_id),
            )
            existing_disc = cursor.fetchone()
            if existing_disc and str(existing_disc.get("decision") or "pending").lower() == "dismissed":
                cursor.execute(
                    """UPDATE device_discoveries
                       SET last_seen_at = CURRENT_TIMESTAMP, evidence_quality = %s
                       WHERE gateway_id=%s AND source_id=%s""",
                    (quality_info, self.gateway_id, source_id),
                )
                return False

            cand_id = str(uuid.uuid4())
            cursor.execute(
                """INSERT INTO device_discoveries
                   (candidate_id, gateway_id, source_id, proposed_type, evidence_quality, is_synced, decision)
                   VALUES (%s, %s, %s, %s, %s, 0, 'pending')
                   ON DUPLICATE KEY UPDATE
                       candidate_id = IF(gateway_id <> VALUES(gateway_id), VALUES(candidate_id), candidate_id),
                       is_synced = IF(gateway_id <> VALUES(gateway_id), 0, is_synced),
                       decision = IF(gateway_id <> VALUES(gateway_id), 'pending', decision),
                       gateway_id = VALUES(gateway_id),
                       last_seen_at = CURRENT_TIMESTAMP,
                       proposed_type = VALUES(proposed_type),
                       evidence_quality = VALUES(evidence_quality)""",
                (cand_id, self.gateway_id, source_id, proposed_type, quality_info),
            )
            return False

    def apply_lpg_edge_state(
        self, conn, source_id: str, sensor_data: Dict[str, Any], quality: Dict[str, Any]
    ) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
        """Apply edge-owned MQ-6 gas estimation and per-node maintenance/tare metadata."""
        if not self.gateway_id:
            return None, None
        if not any(k in sensor_data for k in ("voltage", "mq6_raw_adc", "lpg_weight_kg", "gross_weight_kg")):
            return None, None
        cfg_row: Optional[Dict[str, Any]] = None
        gw_alert_row: Optional[Dict[str, Any]] = None
        maint_row: Optional[Dict[str, Any]] = None
        device_capacity_kg: Optional[float] = None
        try:
            with conn.cursor() as cursor:
                try:
                    cursor.execute(
                        """SELECT mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio, mq6_ro_kohm, mq6_baseline_v,
                                  gas_warn_ppm, gas_crit_ppm, cylinder_tare_kg, rated_capacity_kg,
                                  buzzer_enabled, buzzer_match_branch, buzzer_warn_ppm, buzzer_crit_ppm,
                                  buzzer_warn_v, buzzer_alarm_v
                           FROM lpg_node_config WHERE gateway_id=%s AND source_id=%s""",
                        (self.gateway_id, source_id),
                    )
                except Exception:
                    cursor.execute(
                        """SELECT mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio, mq6_ro_kohm, mq6_baseline_v,
                                  gas_warn_ppm, gas_crit_ppm, cylinder_tare_kg, rated_capacity_kg
                           FROM lpg_node_config WHERE gateway_id=%s AND source_id=%s""",
                        (self.gateway_id, source_id),
                    )
                row = cursor.fetchone()
                if isinstance(row, dict):
                    cfg_row = row
                try:
                    cursor.execute(
                        """SELECT lpg_gas_warn_ppm, lpg_gas_crit_ppm, lpg_low_warn_kg, lpg_low_crit_kg
                           FROM gateway_configuration WHERE gateway_id=%s""",
                        (self.gateway_id,),
                    )
                    grow = cursor.fetchone()
                    if isinstance(grow, dict) and "lpg_gas_warn_ppm" in grow:
                        gw_alert_row = grow
                except Exception:
                    gw_alert_row = None
                cursor.execute(
                    """SELECT session_id, session_kind FROM lpg_maintenance_sessions
                       WHERE gateway_id=%s AND source_id=%s AND status='active'
                       ORDER BY started_at DESC LIMIT 1""",
                    (self.gateway_id, source_id),
                )
                mrow = cursor.fetchone()
                if isinstance(mrow, dict):
                    maint_row = mrow
                cursor.execute(
                    """SELECT capacity_kg FROM device_registry
                       WHERE gateway_id=%s AND source_id=%s""",
                    (self.gateway_id, source_id),
                )
                drow = cursor.fetchone()
                if isinstance(drow, dict):
                    device_capacity_kg = lpg_interpreter.finite_float(drow.get("capacity_kg"))
        except Exception as err:
            # Table may not exist yet before migration 009; fail safe on read without dropping telemetry
            logger.debug("Optional LPG config/maintenance lookup skipped for %s: %s", source_id, type(err).__name__)

        if maint_row and maint_row.get("session_id"):
            quality["maintenance_mode"] = True
            quality["maintenance_session_id"] = maint_row["session_id"]
            quality["maintenance_session_kind"] = maint_row.get("session_kind") or "tank_swap"
            quality["alerts_paused"] = True

        norm_cfg = lpg_interpreter.normalize_node_config(cfg_row, alert_settings=gw_alert_row)
        effective_tare_kg = norm_cfg.get("cylinder_tare_kg")
        effective_cap_kg = norm_cfg.get("rated_capacity_kg")
        if effective_cap_kg is None and device_capacity_kg is not None and device_capacity_kg > 0:
            effective_cap_kg = device_capacity_kg
        has_weight_field = (
            "gross_weight_kg" in sensor_data
            or "weight_valid" in quality
            or "weight_valid" in sensor_data
        )
        if has_weight_field and not quality.get("maintenance_mode"):
            raw_weight_valid = (
                quality.get("weight_valid") is not False
                and sensor_data.get("weight_valid") is not False
            )
            gross_val = lpg_interpreter.finite_float(sensor_data.get("gross_weight_kg"))
            is_fault = (
                lpg_interpreter.HysteresisStateTracker.is_scale_reading_fault(gross_val, raw_weight_valid)
                if "gross_weight_kg" in sensor_data
                else (not raw_weight_valid)
            )
            if is_fault:
                quality["weight_valid"] = False
                quality["scale_fault"] = True
                quality["scale_fault_reason"] = (
                    "negative_weight"
                    if gross_val is not None and gross_val < -0.20
                    else "sensor_unavailable"
                )
                sensor_data.pop("lpg_weight_kg", None)
                sensor_data.pop("lpg_percent", None)
            else:
                quality["weight_valid"] = True
                quality["scale_fault"] = False
                quality.pop("scale_fault_reason", None)
        if quality.get("weight_valid") is not False:
            recomputed = lpg_interpreter.recompute_fuel_metrics(
                sensor_data.get("gross_weight_kg"),
                effective_tare_kg,
                effective_cap_kg,
            )
            if recomputed is not None:
                sensor_data["lpg_weight_kg"], sensor_data["lpg_percent"] = recomputed

        gas_info = lpg_interpreter.estimate_mq6_telemetry(sensor_data.get("voltage"), norm_cfg)
        quality["gas_condition"] = gas_info["gas_condition"]
        quality["ppm_calibrated"] = gas_info["ppm_calibrated"]
        if gas_info["mq6_baseline_v"] is not None:
            quality["mq6_baseline_v"] = gas_info["mq6_baseline_v"]
        if gas_info["estimated_ppm"] is not None:
            sensor_data["estimated_ppm"] = gas_info["estimated_ppm"]

        low_band = (
            lpg_interpreter.resolve_low_lpg_band(
                sensor_data.get("lpg_percent"),
                sensor_data.get("lpg_weight_kg"),
                norm_cfg,
            )
            if quality.get("weight_valid") is not False and not quality.get("maintenance_mode")
            else None
        )
        if quality.get("maintenance_mode"):
            node_mode = "maintenance"
        elif low_band in ("low", "critical"):
            node_mode = "low"
        else:
            node_mode = "online"
        quality["operating_mode"] = node_mode
        eff_buzzer = lpg_interpreter.resolve_effective_buzzer_config(norm_cfg, alert_settings=gw_alert_row)
        bz_enabled_wire = bool(eff_buzzer["buzzer_enabled"])
        bz_warn_wire = round(float(eff_buzzer["wire_warn_v"]), 2)
        bz_alarm_wire = round(float(eff_buzzer["wire_alarm_v"]), 2)
        tare_wire = round(float(effective_tare_kg), 3) if effective_tare_kg is not None else None
        cap_wire = round(float(effective_cap_kg), 3) if effective_cap_kg is not None else None
        state_signature = (
            node_mode,
            bool(quality.get("maintenance_mode")),
            tare_wire,
            cap_wire,
            bz_enabled_wire,
            bz_warn_wire,
            bz_alarm_wire,
        )
        if self.client is not None and self._last_lpg_mode_by_source.get(source_id) != state_signature:
            self._last_lpg_mode_by_source[source_id] = state_signature
            try:
                mode_payload_obj: Dict[str, Any] = {
                    "mode": node_mode,
                    "paused": bool(quality.get("maintenance_mode")),
                    "buzzer_enabled": bz_enabled_wire,
                    "buzzer_warn_v": bz_warn_wire,
                    "buzzer_alarm_v": bz_alarm_wire,
                }
                if tare_wire is not None:
                    mode_payload_obj["tare_kg"] = tare_wire
                if cap_wire is not None:
                    mode_payload_obj["rated_capacity_kg"] = cap_wire
                mode_payload = json.dumps(mode_payload_obj)
                self.client.publish(f"local/devices/{source_id}/mode", mode_payload, qos=1, retain=True)
                if self.branch_id:
                    self.client.publish(
                        f"branches/{self.branch_id}/devices/{source_id}/mode",
                        mode_payload,
                        qos=1,
                        retain=True,
                    )
            except Exception:
                logger.debug("Optional MQTT LPG mode publish skipped for %s", source_id)
        return gas_info, norm_cfg

    def _persist_condition_step(self, conn, source_id: str, condition_key: str, evaluator) -> None:
        if not self.gateway_id:
            return
        try:
            with conn.cursor() as cursor:
                cursor.execute(
                    """SELECT gateway_id, source_id, condition_key, active_episode_id,
                              active_severity, active_fault_code, active_fault_name,
                              pending_state, pending_count, last_sample_identity,
                              last_sample_at, revision
                       FROM edge_condition_states
                       WHERE gateway_id=%s AND source_id=%s AND condition_key=%s
                       FOR UPDATE""",
                    (self.gateway_id, source_id, condition_key),
                )
                row = cursor.fetchone()
                current = (
                    lpg_interpreter.ConditionTrackerState.from_row(row)
                    if isinstance(row, dict)
                    else lpg_interpreter.ConditionTrackerState(
                        gateway_id=self.gateway_id,
                        source_id=source_id,
                        condition_key=condition_key,
                    )
                )
                updated, transition = evaluator(current)
                if updated == current and transition is None:
                    return
                last_at_sql = (
                    updated.last_sample_at.strftime("%Y-%m-%d %H:%M:%S.%f")
                    if updated.last_sample_at
                    else None
                )
                cursor.execute(
                    """INSERT INTO edge_condition_states
                       (gateway_id, source_id, condition_key, active_episode_id,
                        active_severity, active_fault_code, active_fault_name,
                        pending_state, pending_count, last_sample_identity,
                        last_sample_at, revision, updated_at)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, UTC_TIMESTAMP(6))
                       ON DUPLICATE KEY UPDATE
                           active_episode_id = VALUES(active_episode_id),
                           active_severity = VALUES(active_severity),
                           active_fault_code = VALUES(active_fault_code),
                           active_fault_name = VALUES(active_fault_name),
                           pending_state = VALUES(pending_state),
                           pending_count = VALUES(pending_count),
                           last_sample_identity = VALUES(last_sample_identity),
                           last_sample_at = VALUES(last_sample_at),
                           revision = VALUES(revision),
                           updated_at = UTC_TIMESTAMP(6)""",
                    (
                        updated.gateway_id,
                        updated.source_id,
                        updated.condition_key,
                        updated.active_episode_id,
                        updated.active_severity,
                        updated.active_fault_code,
                        updated.active_fault_name,
                        updated.pending_state,
                        updated.pending_count,
                        updated.last_sample_identity,
                        last_at_sql,
                        updated.revision,
                    ),
                )
                if transition is not None:
                    occ_sql = transition["occurred_at"].strftime("%Y-%m-%d %H:%M:%S.%f")
                    outbox_sync_state = 0 if self.is_active else -2
                    cursor.execute(
                        """INSERT INTO edge_incident_outbox
                           (transition_id, gateway_id, source_id, episode_id, domain,
                            condition_key, transition_type, severity, fault_code, fault_name,
                            summary, rule_version, revision, evidence_json, occurred_at, is_synced)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                        (
                            transition["transition_id"],
                            transition["gateway_id"],
                            transition["source_id"],
                            transition["episode_id"],
                            transition["domain"],
                            transition["condition_key"],
                            transition["transition_type"],
                            transition["severity"],
                            transition["fault_code"],
                            transition["fault_name"],
                            transition["summary"],
                            transition["rule_version"],
                            transition["revision"],
                            json.dumps(transition["evidence"]),
                            occ_sql,
                            outbox_sync_state,
                        ),
                    )
        except Exception as err:
            err_code = err.args[0] if getattr(err, "args", None) else None
            if err_code == 1146:
                logger.debug("Optional edge incident tables not installed yet")
                return
            raise

    def _record_lpg_conditions(
        self,
        conn,
        source_id: str,
        sensor_data: Dict[str, Any],
        quality: Dict[str, Any],
        gas_info: Optional[Dict[str, Any]],
        norm_cfg: Optional[Dict[str, Any]],
        sample_identity: str,
        sample_at: datetime,
    ) -> None:
        if gas_info is None and not any(
            k in sensor_data for k in ("lpg_percent", "temperature_c", "temp_c", "ambient_temp_c")
        ):
            return
        maint_mode = bool(quality.get("maintenance_mode"))
        # Low LPG fuel level serves as an operator replacement reminder only, not an incident.
        self._persist_condition_step(
            conn,
            source_id,
            "lpg_fuel",
            lambda st: self.hysteresis_tracker.clear_legacy_lpg_fuel_episode(
                st,
                sample_identity=sample_identity,
                sample_at=sample_at,
            ),
        )
        if gas_info is not None:
            self._persist_condition_step(
                conn,
                source_id,
                "gas_concentration",
                lambda st: self.hysteresis_tracker.evaluate_gas_concentration(
                    st,
                    gas_info=gas_info,
                    node_config=norm_cfg,
                    sample_identity=sample_identity,
                    sample_at=sample_at,
                    maintenance_mode=maint_mode,
                ),
            )
        raw_temp = (
            sensor_data.get("temperature_c")
            if "temperature_c" in sensor_data
            else sensor_data.get("temp_c")
            if "temp_c" in sensor_data
            else sensor_data.get("ambient_temp_c")
        )
        if raw_temp is not None:
            self._persist_condition_step(
                conn,
                source_id,
                "high_temperature",
                lambda st: self.hysteresis_tracker.evaluate_high_temperature(
                    st,
                    temperature_c=raw_temp,
                    sample_identity=sample_identity,
                    sample_at=sample_at,
                    maintenance_mode=maint_mode,
                ),
            )
        # Scale fault serves as an operator notification only, never an incident.
        self._persist_condition_step(
            conn,
            source_id,
            "lpg_scale_fault",
            lambda st: self.hysteresis_tracker.clear_legacy_scale_fault_episode(
                st,
                sample_identity=sample_identity,
                sample_at=sample_at,
            ),
        )

    def _record_machine_condition(
        self,
        conn,
        source_id: str,
        data: Dict[str, Any],
        sample_identity: str,
        sample_at: datetime,
    ) -> None:
        self._persist_condition_step(
            conn,
            source_id,
            "machine_fault",
            lambda st: self.hysteresis_tracker.evaluate_machine_fault(
                st,
                machine_state=str(data.get("state") or ""),
                fault_code=data.get("fault_code"),
                fault_name=data.get("fault_name"),
                sample_identity=sample_identity,
                sample_at=sample_at,
            ),
        )

    def normalize_payload(self, raw_payload: str, topic_device: Optional[str]) -> Tuple[str, str, Dict[str, Any]]:
        """Parses and normalizes telemetry payload for local MariaDB persistence."""
        parsed = json.loads(raw_payload)
        source_id = topic_device or parsed.get("device_id") or parsed.get("node_id") or "unknown_node"
        recorded_at = self.parse_to_sql_datetime(parsed.get("recorded_at") or parsed.get("timestamp"))

        if "data" in parsed and isinstance(parsed["data"], dict):
            sensor_data = parsed["data"]
        else:
            sensor_data = parsed.copy()
            sensor_data.pop("device_id", None)
            sensor_data.pop("branch_id", None)
            sensor_data.pop("recorded_at", None)

        return source_id, recorded_at, sensor_data

    def on_message(self, client, userdata, msg):
        try:
            if msg.topic.endswith("/presence"):
                self.ingest_machine_presence(msg)
                return
            if msg.topic.endswith("/cycle-events"):
                self.ingest_cycle_event(client, msg)
                return
            raw_payload = msg.payload.decode("utf-8")
            is_local_topic = msg.topic.startswith("local/devices/")
            if msg.topic != TOPIC_LEGACY:
                if is_local_topic and not self.gateway_id:
                    logger.warning("Rejected local topic before gateway identity initialization")
                    return
                if not is_local_topic and not self.is_active:
                    logger.warning("Rejected branch topic before gateway activation")
                    return
            topic_device = self.parse_topic_device(msg.topic)
            if msg.topic != TOPIC_LEGACY and topic_device is None:
                logger.warning("Rejected topic outside paired branch: %s", msg.topic)
                return
            parsed = json.loads(raw_payload)
            if topic_device and parsed.get("device_id") not in (None, topic_device):
                logger.warning("Rejected device identity mismatch on %s", msg.topic)
                return
            source_id, recorded_at, sensor_data = self.normalize_payload(raw_payload, topic_device)
            receipt_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f")

            sequence = parsed.get("sequence", sensor_data.get("sequence", sensor_data.get("seq")))
            boot_id = parsed.get("boot_id", sensor_data.get("boot_id"))

            record_id = str(uuid.uuid4())
            conn = self.get_db_connection()

            # Ensure discovery candidate recorded if unknown
            if msg.topic == TOPIC_LEGACY:
                approved = False
                quarantine = "legacy_unattributed"
            else:
                self._pending_source_kind_hint = parsed.get("source_kind")
                try:
                    approved = self.ensure_device_registered_or_discovered(conn, source_id, sensor_data)
                finally:
                    self._pending_source_kind_hint = None
                if not approved:
                    quarantine = "pending_device"
                elif not boot_id or sequence is None:
                    quarantine = "invalid_identity"
                elif not self.is_active:
                    quarantine = "pre_pairing_local"
                else:
                    quarantine = None
            quality = parsed.get("quality") if isinstance(parsed.get("quality"), dict) else {}
            buzzer_status = lpg_interpreter.normalize_buzzer_telemetry(parsed.get("buzzer"))
            if buzzer_status is not None:
                quality["buzzer"] = buzzer_status
            gas_info: Optional[Dict[str, Any]] = None
            norm_cfg: Optional[Dict[str, Any]] = None
            if msg.topic != TOPIC_LEGACY and approved:
                boot_tracker = getattr(self, "_last_lpg_boot_id_by_source", None)
                if boot_tracker is None:
                    boot_tracker = {}
                    self._last_lpg_boot_id_by_source = boot_tracker
                if boot_id and boot_tracker.get(source_id) != boot_id:
                    boot_tracker[source_id] = boot_id
                    if isinstance(getattr(self, "_last_lpg_mode_by_source", None), dict):
                        self._last_lpg_mode_by_source.pop(source_id, None)
                gas_info, norm_cfg = self.apply_lpg_edge_state(conn, source_id, sensor_data, quality)
            source_time_quality = self.source_time_quality(parsed.get("recorded_at") or parsed.get("timestamp"))
            is_legacy = msg.topic == TOPIC_LEGACY
            is_lpg_live = (
                not is_legacy
                and approved
                and quarantine in (None, "pre_pairing_local")
                and lpg_interpreter.is_lpg_sensor_payload(sensor_data)
            )
            persist_history = True
            persist_reason = "telemetry"
            presence_supported = False
            pres_recent_json: Optional[str] = None
            receipt_dt = datetime.strptime(receipt_at, "%Y-%m-%d %H:%M:%S.%f").replace(tzinfo=timezone.utc)
            recorded_dt = datetime.strptime(recorded_at, "%Y-%m-%d %H:%M:%S.%f").replace(tzinfo=timezone.utc)
            effective_sample_dt = (
                min(recorded_dt, receipt_dt)
                if source_time_quality in ("device_reported", "assumed_utc")
                and recorded_dt <= receipt_dt + timedelta(seconds=60)
                else receipt_dt
            )

            if is_lpg_live:
                try:
                    with conn.cursor() as cursor:
                        cursor.execute(
                            """SELECT boot_id, sequence, data_payload, recent_samples_json,
                                      last_history_saved_at, last_history_boot_id,
                                      last_history_payload, last_history_quality
                               FROM lpg_presence
                               WHERE gateway_id=%s AND source_id=%s
                               FOR UPDATE""",
                            (self.gateway_id, source_id),
                        )
                        pres_row = cursor.fetchone()
                    presence_supported = True
                except Exception as err:
                    err_code = err.args[0] if getattr(err, "args", None) else None
                    if err_code == 1146:
                        logger.debug("Optional lpg_presence table not installed yet")
                        pres_row = None
                    else:
                        raise

                if presence_supported:
                    if isinstance(pres_row, dict) and "boot_id" in pres_row and "sequence" in pres_row:
                        try:
                            prev_seq = int(pres_row["sequence"])
                            curr_seq = int(sequence)
                        except (TypeError, ValueError):
                            prev_seq, curr_seq = -1, -2
                        if pres_row.get("boot_id") == boot_id and curr_seq >= 0 and prev_seq >= curr_seq:
                            conn.rollback()
                            if prev_seq == curr_seq:
                                try:
                                    prev_payload = json.loads(pres_row.get("data_payload") or "{}")
                                except ValueError:
                                    prev_payload = None
                                if prev_payload == sensor_data:
                                    self._publish_telemetry_ack(client, source_id, boot_id, sequence)
                            return

                        def _json_dict(raw_val: Any) -> Optional[Dict[str, Any]]:
                            if isinstance(raw_val, dict):
                                return raw_val
                            if isinstance(raw_val, str) and raw_val.strip():
                                try:
                                    obj = json.loads(raw_val)
                                    return obj if isinstance(obj, dict) else None
                                except ValueError:
                                    return None
                            return None

                        checkpoint_seconds = int(
                            os.getenv(
                                "LPG_HISTORY_CHECKPOINT_SECONDS",
                                str(lpg_interpreter.DEFAULT_LPG_HISTORY_CHECKPOINT_SECONDS),
                            )
                        )
                        min_weight_history_seconds = int(
                            os.getenv(
                                "LPG_MIN_WEIGHT_HISTORY_SECONDS",
                                str(lpg_interpreter.DEFAULT_LPG_MIN_WEIGHT_HISTORY_SECONDS),
                            )
                        )
                        last_saved_quality_dict = _json_dict(pres_row.get("last_history_quality"))
                        persist_history, persist_reason = lpg_interpreter.should_persist_lpg_history(
                            sensor_data,
                            quality,
                            effective_sample_dt,
                            boot_id=str(boot_id),
                            last_saved_at=pres_row.get("last_history_saved_at"),
                            last_saved_boot_id=pres_row.get("last_history_boot_id"),
                            last_saved_payload=_json_dict(pres_row.get("last_history_payload")),
                            last_saved_quality=last_saved_quality_dict,
                            checkpoint_seconds=checkpoint_seconds,
                            min_weight_history_seconds=min_weight_history_seconds,
                        )
                        # Debounce single-sample HX711 operating_mode / weight_valid flickers
                        # before writing durable history rows.
                        if (
                            persist_history
                            and persist_reason == "mode_or_quality_change"
                            and isinstance(last_saved_quality_dict, dict)
                        ):
                            volatile_keys = ("operating_mode", "weight_valid")
                            stable_keys = (
                                "maintenance_mode",
                                "maintenance_session_kind",
                                "gas_condition",
                                "ppm_calibrated",
                                "temperature_valid",
                                "humidity_valid",
                            )
                            only_volatile_changed = all(
                                quality.get(k) == last_saved_quality_dict.get(k) for k in stable_keys
                            ) and any(
                                quality.get(k) != last_saved_quality_dict.get(k) for k in volatile_keys
                            )
                            if only_volatile_changed:
                                flip_tracker = getattr(self, "_lpg_volatile_flip_tracker", None)
                                if not isinstance(flip_tracker, dict):
                                    flip_tracker = {}
                                    self._lpg_volatile_flip_tracker = flip_tracker
                                sig = tuple(quality.get(k) for k in volatile_keys)
                                prev_sig, prev_cnt = flip_tracker.get(source_id, (None, 0))
                                curr_cnt = prev_cnt + 1 if prev_sig == sig else 1
                                flip_tracker[source_id] = (sig, curr_cnt)
                                if curr_cnt < 3:
                                    persist_history, persist_reason = False, "volatile_mode_debounced"
                            else:
                                flip_tracker = getattr(self, "_lpg_volatile_flip_tracker", None)
                                if isinstance(flip_tracker, dict):
                                    flip_tracker.pop(source_id, None)
                        else:
                            flip_tracker = getattr(self, "_lpg_volatile_flip_tracker", None)
                            if isinstance(flip_tracker, dict):
                                flip_tracker.pop(source_id, None)
                        existing_recent = pres_row.get("recent_samples_json")
                    else:
                        existing_recent = None
                        persist_history, persist_reason = True, "initial"

                    pres_recent_json = json.dumps(
                        lpg_interpreter.update_recent_lpg_samples(
                            existing_recent,
                            record_id=record_id,
                            sample_at=effective_sample_dt,
                            sensor_data=sensor_data,
                            quality=quality,
                        )
                    )

            payload_json = json.dumps(sensor_data)
            quality_json = json.dumps(quality)
            source_kind = parsed.get("source_kind", "physical")

            with conn.cursor() as cursor:
                if persist_history:
                    sql = """
                        INSERT INTO sensor_telemetry
                        (record_id, gateway_id, source_id, boot_id, sequence, source_kind,
                         source_time_quality, quality_metadata, device_id, recorded_at,
                         gateway_receipt_at, data_payload, is_synced, quarantine_reason)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
                    """
                    is_synced_val = 0 if quarantine is None else (-2 if quarantine == "pre_pairing_local" else -1)
                    cursor.execute(
                        sql,
                        (
                            record_id,
                            self.gateway_id if self.gateway_id and not is_legacy else None,
                            source_id,
                            boot_id,
                            sequence,
                            source_kind,
                            source_time_quality,
                            quality_json,
                            source_id,
                            recorded_at,
                            receipt_at,
                            payload_json,
                            is_synced_val,
                            quarantine,
                        ),
                    )
                if is_lpg_live and presence_supported:
                    cursor.execute(
                        """INSERT INTO lpg_presence
                           (gateway_id, source_id, boot_id, sequence, source_kind,
                            source_time_quality, recorded_at, gateway_receipt_at,
                            data_payload, quality_metadata, recent_samples_json,
                            last_history_saved_at, last_history_boot_id,
                            last_history_payload, last_history_quality, updated_at)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, UTC_TIMESTAMP(6))
                           ON DUPLICATE KEY UPDATE
                             boot_id=VALUES(boot_id),
                             sequence=VALUES(sequence),
                             source_kind=VALUES(source_kind),
                             source_time_quality=VALUES(source_time_quality),
                             recorded_at=VALUES(recorded_at),
                             gateway_receipt_at=VALUES(gateway_receipt_at),
                             data_payload=VALUES(data_payload),
                             quality_metadata=VALUES(quality_metadata),
                             recent_samples_json=VALUES(recent_samples_json),
                             last_history_saved_at=COALESCE(VALUES(last_history_saved_at), last_history_saved_at),
                             last_history_boot_id=COALESCE(VALUES(last_history_boot_id), last_history_boot_id),
                             last_history_payload=COALESCE(VALUES(last_history_payload), last_history_payload),
                             last_history_quality=COALESCE(VALUES(last_history_quality), last_history_quality),
                             updated_at=UTC_TIMESTAMP(6)""",
                        (
                            self.gateway_id,
                            source_id,
                            boot_id,
                            sequence,
                            source_kind,
                            source_time_quality,
                            recorded_at,
                            receipt_at,
                            payload_json,
                            quality_json,
                            pres_recent_json,
                            receipt_at if persist_history else None,
                            boot_id if persist_history else None,
                            payload_json if persist_history else None,
                            quality_json if persist_history else None,
                        ),
                    )

            if not is_legacy and approved and quarantine in (None, "pre_pairing_local"):
                self._record_lpg_conditions(
                    conn,
                    source_id,
                    sensor_data,
                    quality,
                    gas_info,
                    norm_cfg,
                    f"{boot_id}:{sequence}",
                    recorded_dt,
                )
            conn.commit()

            if not is_legacy and approved and boot_id and sequence is not None:
                self._publish_telemetry_ack(client, source_id, boot_id, sequence)

            if persist_history:
                logger.info("Ingested telemetry (%s) [%s] from %s (record_id=%s)", persist_reason, msg.topic, source_id, record_id)
            else:
                logger.debug("Updated LPG presence (%s) for %s (seq=%s)", persist_reason, source_id, sequence)

        except json.JSONDecodeError as err:
            logger.warning("Discarded non-JSON MQTT payload on '%s': %s", msg.topic, err)
        except Exception as err:
            if pymysql and isinstance(err, pymysql.err.IntegrityError):
                if self.connection:
                    self.connection.rollback()
                if msg.topic != TOPIC_LEGACY and self.gateway_id:
                    try:
                        with self.get_db_connection().cursor() as cursor:
                            cursor.execute("""SELECT data_payload FROM sensor_telemetry
                                WHERE gateway_id=%s AND source_id=%s AND boot_id=%s AND sequence=%s
                                AND (quarantine_reason IS NULL OR quarantine_reason='pre_pairing_local')""",
                                (self.gateway_id, source_id, boot_id, sequence))
                            existing = cursor.fetchone()
                        if existing and json.loads(existing["data_payload"]) == sensor_data:
                            self._publish_telemetry_ack(client, source_id, boot_id, sequence)
                    except (UnboundLocalError, pymysql.MySQLError, ValueError):
                        logger.exception("Duplicate telemetry acknowledgement check failed")
                logger.debug("Duplicate committed source sample suppressed on %s", msg.topic)
            elif pymysql and isinstance(err, pymysql.MySQLError):
                logger.error("Database persistence failed on MQTT ingest: %s", err)
                if self.connection:
                    self.connection.rollback()
            else:
                logger.error("Unexpected error in MQTT on_message: %s", err, exc_info=True)

    def ingest_machine_presence(self, msg):
        """Upsert an approved machine heartbeat or register an uncommissioned discovery candidate."""
        source_id = self.parse_device_topic(msg.topic, "presence")
        is_local_topic = msg.topic.startswith("local/devices/")
        if not source_id:
            return
        if is_local_topic and not self.gateway_id:
            return
        if not is_local_topic and not self.is_active:
            return
        try:
            sample = json.loads(msg.payload)
            data = sample.get("data")
            boot_id = sample.get("boot_id")
            sequence = sample.get("sequence")
            if (sample.get("device_id") != source_id
                    or not isinstance(data, dict)
                    or data.get("state") not in ("idle", "running", "paused", "error", "maintenance")
                    or not isinstance(boot_id, str) or not 1 <= len(boot_id) <= 64
                    or type(sequence) is not int or sequence < 0):
                return
            conn = self.get_db_connection()
            self._pending_source_kind_hint = sample.get("source_kind") or "simulated"
            try:
                approved = self.ensure_device_registered_or_discovered(conn, source_id, data)
            finally:
                self._pending_source_kind_hint = None
            if not approved:
                conn.commit()
                return
            if sample.get("source_kind") != "simulated":
                conn.rollback()
                return
            with conn.cursor() as cursor:
                cursor.execute("""SELECT source_id FROM device_registry WHERE gateway_id=%s AND source_id=%s
                    AND status IN ('active', 'maintenance') AND source_kind='simulated'
                    AND device_type IN ('washer','dryer','washer_dryer')""", (self.gateway_id, source_id))
                if not cursor.fetchone():
                    conn.rollback()
                    return
                cursor.execute("""SELECT boot_id, sequence FROM machine_presence
                    WHERE gateway_id=%s AND source_id=%s FOR UPDATE""", (self.gateway_id, source_id))
                current = cursor.fetchone()
                if current and current["boot_id"] == boot_id and current["sequence"] >= sequence:
                    conn.rollback()
                    return
                if current:
                    cursor.execute("""UPDATE machine_presence SET boot_id=%s, sequence=%s,
                        state_payload=%s, last_seen_at=UTC_TIMESTAMP(6)
                        WHERE gateway_id=%s AND source_id=%s""",
                        (boot_id, sequence, json.dumps(data), self.gateway_id, source_id))
                else:
                    cursor.execute("""INSERT INTO machine_presence
                        (gateway_id,source_id,boot_id,sequence,state_payload,last_seen_at)
                        VALUES (%s,%s,%s,%s,%s,UTC_TIMESTAMP(6))""",
                        (self.gateway_id, source_id, boot_id, sequence, json.dumps(data)))
            self._record_machine_condition(
                conn,
                source_id,
                data,
                f"{boot_id}:{sequence}",
                datetime.now(timezone.utc),
            )
            conn.commit()
        except (ValueError, TypeError, pymysql.MySQLError):
            if self.connection:
                self.connection.rollback()
            logger.exception("Machine presence update failed")

    def ingest_cycle_event(self, client, msg):
        """Commit an approved simulator event before acknowledging its stable cycle ID."""
        source_id = self.parse_device_topic(msg.topic, "cycle-events")
        is_local_topic = msg.topic.startswith("local/devices/")
        if not source_id:
            return
        if is_local_topic and not self.gateway_id:
            return
        if not is_local_topic and not self.is_active:
            return
        event = json.loads(msg.payload)
        if not isinstance(event, dict) or event.get("source_id") != source_id or event.get("source_kind") != "simulated":
            return
        try:
            cycle_id = str(uuid.UUID(event["cycle_id"]))
            started = datetime.fromisoformat(event["started_at"].replace("Z", "+00:00"))
            finished = datetime.fromisoformat(event["finished_at"].replace("Z", "+00:00"))
            if started.tzinfo is None or finished.tzinfo is None or finished < started:
                return
            price = Decimal(str(event["price_myr"]))
            target = event["target_seconds"]
            running = event["running_seconds"]
            daily = event.get("running_by_day")
            if daily is None:
                daily = {finished.astimezone(ZoneInfo("Asia/Kuala_Lumpur")).date().isoformat(): running}
            first_local_day = started.astimezone(ZoneInfo("Asia/Kuala_Lumpur")).date().isoformat()
            last_local_day = finished.astimezone(ZoneInfo("Asia/Kuala_Lumpur")).date().isoformat()
            if (event["outcome"] not in {"completed", "stopped", "faulted", "interrupted"}
                    or not isinstance(event["program_id"], str)
                    or not re.fullmatch(r"(?:quick|standard|p_[a-f0-9]{12})", event["program_id"])
                    or not price.is_finite() or not 0 <= price <= 999
                    or type(target) is not int or not 1 <= target <= 7200
                    or type(running) is not int or not 0 <= running <= target):
                return
            if (not isinstance(daily, dict) or len(daily) > 3
                    or any(not isinstance(day, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day)
                           or not first_local_day <= day <= last_local_day
                           or type(amount) is not int or amount < 0 for day, amount in daily.items())
                    or sum(daily.values()) != running):
                return
        except (KeyError, ValueError, TypeError, InvalidOperation):
            return
        conn = self.get_db_connection()
        try:
            with conn.cursor() as cursor:
                cursor.execute("""SELECT source_id FROM device_registry WHERE gateway_id=%s AND source_id=%s
                    AND status IN ('active', 'maintenance') AND source_kind='simulated' AND device_type IN ('washer','dryer','washer_dryer')""",
                    (self.gateway_id, source_id))
                if not cursor.fetchone():
                    return
                cursor.execute("""SELECT program_id,price_myr,target_seconds,running_seconds,outcome,started_at,finished_at
                    FROM machine_cycles WHERE gateway_id=%s AND cycle_id=%s FOR UPDATE""",
                    (self.gateway_id, cycle_id))
                existing = cursor.fetchone()
                expected = (event["program_id"], price, target, running, event["outcome"],
                    self.parse_to_sql_datetime(started), self.parse_to_sql_datetime(finished))
                if existing and tuple(existing[key] for key in ("program_id", "price_myr", "target_seconds",
                        "running_seconds", "outcome", "started_at", "finished_at")) != expected:
                    conn.rollback()
                    return
                if existing:
                    cursor.execute("""SELECT local_date,running_seconds FROM machine_cycle_daily_runtime
                        WHERE gateway_id=%s AND cycle_id=%s FOR UPDATE""", (self.gateway_id, cycle_id))
                    current_daily = {str(row["local_date"]): row["running_seconds"] for row in cursor.fetchall()}
                    if current_daily and current_daily != daily:
                        conn.rollback()
                        return
                cloud_eligible = 1 if self.is_active else 0
                cursor.execute("""INSERT IGNORE INTO machine_cycles
                    (cycle_id,gateway_id,source_id,program_id,price_myr,target_seconds,running_seconds,
                     outcome,started_at,finished_at,cloud_eligible) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (cycle_id, self.gateway_id, source_id, event["program_id"], price, target, running,
                     event["outcome"], self.parse_to_sql_datetime(started), self.parse_to_sql_datetime(finished), cloud_eligible))
                for day, amount in daily.items():
                    cursor.execute("""INSERT INTO machine_cycle_daily_runtime
                        (gateway_id,cycle_id,local_date,running_seconds) VALUES (%s,%s,%s,%s)
                        ON DUPLICATE KEY UPDATE running_seconds=VALUES(running_seconds)""",
                        (self.gateway_id, cycle_id, day, amount))
            conn.commit()
        except Exception:
            conn.rollback()
            logger.exception("Cycle event persistence failed")
            return
        ack_payload = json.dumps({"cycle_id": cycle_id})
        client.publish(f"local/devices/{source_id}/cycle-event-acks", ack_payload, qos=1)
        if self.branch_id:
            client.publish(f"branches/{self.branch_id}/devices/{source_id}/cycle-event-acks", ack_payload, qos=1)

    def start(self):
        if self.client is None or not DB_PASSWORD or not MQTT_USERNAME or not MQTT_PASSWORD:
            raise RuntimeError("Database and authenticated MQTT credentials are required")
        logger.info("Connecting to MQTT broker %s:%d...", MQTT_BROKER, MQTT_PORT)
        self.client.connect(MQTT_BROKER, MQTT_PORT, keepalive=MQTT_KEEPALIVE)
        self.client.loop_start()

    def stop(self):
        logger.info("Stopping Edge Ingestion Worker...")
        self.running = False
        try:
            self.client.loop_stop()
            self.client.disconnect()
        except Exception:
            pass
        if self.connection and self.connection.open:
            self.connection.close()
        if self.state_connection and self.state_connection.open:
            self.state_connection.close()
        logger.info("Ingestion worker stopped cleanly.")


def main():
    logger.info("Starting SpinSense Edge MQTT Ingestion Worker on Raspberry Pi 5...")
    worker = EdgeIngestionWorker()

    def handle_shutdown(signum, frame):
        logger.info("Received shutdown signal (%s). Exiting cleanly...", signum)
        worker.stop()
        sys.exit(0)

    signal.signal(signal.SIGINT, handle_shutdown)
    signal.signal(signal.SIGTERM, handle_shutdown)

    worker.start()

    try:
        while worker.running:
            worker.refresh_gateway_state()
            time.sleep(1)
    except KeyboardInterrupt:
        handle_shutdown(signal.SIGINT, None)


if __name__ == "__main__":
    main()
