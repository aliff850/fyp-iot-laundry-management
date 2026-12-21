"""
SpinSense Pi 5 Edge-to-Cloud Telemetry & Discovery Sync Worker
Adheres to PRD §5.3 Durable Synchronization, TI-03 Acknowledged Protocol,
and Branch Gateway and Device Onboarding Plan (docs/GATEWAY_DEVICE_ONBOARDING_PLAN.md).
"""

import hashlib
import json
import logging
import os
import signal
import sys
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

try:
    import pymysql
    from pymysql.cursors import DictCursor
except ImportError:
    pymysql = None
    DictCursor = None
try:
    import paho.mqtt.client as mqtt
except ImportError:
    mqtt = None
try:
    import requests
    from requests.adapters import HTTPAdapter
    from urllib3.util.retry import Retry
except ImportError:
    requests = None
    HTTPAdapter = None
    Retry = None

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
logger = logging.getLogger("spinsense.sync")

# --- Environment & Configuration ---
DB_HOST = os.getenv("SPINSENSE_DB_HOST", "localhost")
DB_USER = os.getenv("SPINSENSE_DB_USER", "edge_user")
DB_PASSWORD = os.getenv("SPINSENSE_DB_PASSWORD", "")
DB_NAME = os.getenv("SPINSENSE_DB_NAME", "edge_iot")

CLOUD_BASE_URL = os.getenv("SPINSENSE_CLOUD_BASE", "").rstrip("/")

API_TIMEOUT_SECONDS = 10
BATCH_SIZE = 50
BASE_INTERVAL_SECONDS = max(2.0, float(os.getenv("SYNC_POLL_INTERVAL_SECONDS", "10.0")))
ACTIVE_POLL_INTERVAL_SECONDS = 2.0
ACTIVE_POLL_BURST_SECONDS = 30.0
EMPTY_SYNC_HEARTBEAT_SECONDS = max(10.0, float(os.getenv("EMPTY_SYNC_HEARTBEAT_SECONDS", "60.0")))
TELEMETRY_FLUSH_INTERVAL_SECONDS = max(0.0, float(os.getenv("TELEMETRY_FLUSH_INTERVAL_SECONDS", "15.0")))
MAX_BACKOFF_SECONDS = 60.0

RUNNING = True


def handle_shutdown(signum, frame):
    global RUNNING
    logger.info("Shutdown signal received (%s). Draining active cycle...", signum)
    RUNNING = False


signal.signal(signal.SIGINT, handle_shutdown)
signal.signal(signal.SIGTERM, handle_shutdown)


class EdgeSyncWorker:
    def __init__(self):
        self.session = self._init_http_session()
        self.connection: Optional[Any] = None
        self.state_connection: Optional[Any] = None
        self.backoff_delay = BASE_INTERVAL_SECONDS

        self.gateway_id: Optional[str] = None
        self.credential: Optional[str] = None
        self.status = "unpaired"
        self.branch_id: Optional[str] = None
        self.config_revision = 1
        self.last_machine_state: Dict[str, Tuple[str, int]] = {}
        self.reported_machine_results: Dict[str, str] = {}
        self.last_lpg_state_digest: Optional[str] = None
        self.last_lpg_presence_push: Dict[str, Dict[str, Any]] = {}
        self.last_empty_sync_heartbeat_at: Optional[float] = None
        self.last_alert_settings_digest: Optional[str] = None
        self.active_poll_until: float = 0.0
        self.last_telemetry_flush_at: Optional[float] = None
        self._combined_poll_supported: bool = True

    def _clear_sync_caches(self) -> None:
        self.last_machine_state.clear()
        self.reported_machine_results.clear()
        self.last_lpg_state_digest = None
        self.last_lpg_presence_push.clear()
        self.last_empty_sync_heartbeat_at = None
        self.last_alert_settings_digest = None
        self.active_poll_until = 0.0
        self.last_telemetry_flush_at = None
        self._combined_poll_supported = True

    def _mark_active_poll_burst(self) -> None:
        self.active_poll_until = max(self.active_poll_until, time.monotonic() + ACTIVE_POLL_BURST_SECONDS)
        self.backoff_delay = ACTIVE_POLL_INTERVAL_SECONDS

    def _next_idle_delay(self) -> float:
        if time.monotonic() < self.active_poll_until:
            return ACTIVE_POLL_INTERVAL_SECONDS
        return BASE_INTERVAL_SECONDS

    def _handle_http_forbidden(self, status_code: Optional[int]) -> bool:
        if status_code == 403:
            self.refresh_cloud_gateway_status()
            return True
        return False

    def _ingest_machine_commands(self, commands: Any) -> bool:
        if not isinstance(commands, list) or len(commands) > 20:
            raise ValueError("Invalid cloud command batch")
        received_any = False
        for command in commands:
            try:
                command_id = str(uuid.UUID(command["command_id"]))
                source_id = command["source_id"]
                action = command["action"]
                arguments = command["arguments"]
                expires_at = datetime.fromisoformat(command["expires_at"].replace("Z", "+00:00"))
                if (expires_at.tzinfo is None or expires_at <= datetime.now(timezone.utc)
                        or action not in {"start", "pause", "resume", "stop", "set_settings", "delete_program", "clear_fault", "start_maintenance"}
                        or not isinstance(arguments, dict)):
                    continue
                with self.get_db_connection().cursor() as cursor:
                    cursor.execute("""SELECT source_id FROM device_registry WHERE gateway_id=%s
                        AND source_id=%s AND status IN ('active', 'maintenance')
                        AND source_kind='simulated' AND cloud_sync_state='synced'""",
                        (self.gateway_id, source_id))
                    if not cursor.fetchone():
                        self.get_db_connection().rollback()
                        continue
                    cursor.execute("""SELECT gateway_id,source_id,action,arguments_json
                        FROM machine_commands WHERE command_id=%s""", (command_id,))
                    existing = cursor.fetchone()
                    if not existing:
                        cursor.execute("""INSERT IGNORE INTO machine_commands
                            (command_id,gateway_id,source_id,action,arguments_json,actor,issued_at,expires_at)
                            VALUES (%s,%s,%s,%s,%s,'cloud operator',UTC_TIMESTAMP(6),%s)""",
                            (command_id, self.gateway_id, source_id, action, json.dumps(arguments),
                             expires_at.astimezone(timezone.utc).replace(tzinfo=None)))
                        received_any = True
                    elif (existing["gateway_id"] != self.gateway_id or existing["source_id"] != source_id
                            or existing["action"] != action
                            or json.loads(existing["arguments_json"]) != arguments):
                        logger.warning("Conflicting cloud command ID was rejected")
                        self.get_db_connection().rollback()
                        continue
                    dc = command.get("demo_checkout")
                    if isinstance(dc, dict) and dc.get("request_id"):
                        demo_req_id = str(uuid.UUID(str(dc["request_id"])))
                        dc_confirmed_dt = self._utc_dt(dc.get("confirmed_at")) or datetime.now(timezone.utc)
                        cursor.execute(
                            """UPDATE demo_checkouts
                               SET confirmed_at = COALESCE(confirmed_at, %s),
                                   command_id = COALESCE(command_id, %s)
                               WHERE gateway_id = %s AND request_id = %s""",
                            (
                                dc_confirmed_dt.replace(tzinfo=None),
                                command_id,
                                self.gateway_id,
                                demo_req_id,
                            ),
                        )
                self.get_db_connection().commit()
            except (KeyError, TypeError, ValueError, pymysql.MySQLError):
                self.get_db_connection().rollback()
                logger.warning("Rejected invalid cloud command envelope")
        return received_any

    def _upload_machine_states(self, headers: Dict[str, str], read_conn: Any) -> None:
        with read_conn.cursor() as cursor:
            cursor.execute("""SELECT p.source_id,p.boot_id,p.sequence,p.state_payload,p.last_seen_at
                FROM machine_presence p JOIN device_registry d
                  ON d.gateway_id=p.gateway_id AND d.source_id=p.source_id
                WHERE p.gateway_id=%s AND d.status IN ('active', 'maintenance')
                  AND d.source_kind='simulated' AND d.cloud_sync_state='synced'
                  AND p.last_seen_at >= UTC_TIMESTAMP(6)-INTERVAL 45 SECOND""",
                (self.gateway_id,))
            states = cursor.fetchall()
        for state in states:
            identity = (state["boot_id"], state["sequence"])
            if identity == self.last_machine_state.get(state["source_id"]):
                continue
            try:
                response = self.session.post(f"{CLOUD_BASE_URL}/edge/machine-state",
                    headers=headers, timeout=API_TIMEOUT_SECONDS,
                    json={"source_id": state["source_id"], "boot_id": state["boot_id"],
                          "sequence": state["sequence"],
                          "gateway_seen_at": state["last_seen_at"].replace(tzinfo=timezone.utc).isoformat(),
                          "state": json.loads(state["state_payload"])})
                if response.status_code == 200:
                    self.last_machine_state[state["source_id"]] = identity
                else:
                    logger.warning(
                        "Machine state sync returned HTTP %s: %s",
                        response.status_code,
                        (response.text or "")[:160],
                    )
                    if self._handle_http_forbidden(response.status_code):
                        return
            except (requests.exceptions.RequestException, ValueError) as error:
                logger.warning("Machine state sync failed: %s", type(error).__name__)

    def _upload_machine_command_results(self, headers: Dict[str, str], read_conn: Any) -> None:
        with read_conn.cursor() as cursor:
            cursor.execute("""SELECT command_id,status,reason FROM machine_commands
                WHERE gateway_id=%s AND actor='cloud operator'
                AND status IN ('succeeded','failed','expired','unknown')
                ORDER BY issued_at DESC LIMIT 100""", (self.gateway_id,))
            results = cursor.fetchall()
        for result in results:
            if self.reported_machine_results.get(result["command_id"]) == result["status"]:
                continue
            try:
                response = self.session.post(f"{CLOUD_BASE_URL}/edge/machine-command-results",
                    headers=headers, timeout=API_TIMEOUT_SECONDS,
                    json={"command_id": result["command_id"], "status": result["status"],
                          "reason": result["reason"]})
                if response.status_code == 200:
                    self.reported_machine_results[result["command_id"]] = result["status"]
            except requests.exceptions.RequestException:
                logger.warning("Cloud machine-command result delivery failed")

    def sync_machine_operations(self, *, poll_commands: bool = True):
        """Exchange current state and durable commands through the gateway identity."""
        if self.status != "active" or not self.credential:
            return
        headers = {"Authorization": f"Bearer {self.credential}"}
        read_conn = self.get_state_db_connection()
        self._upload_machine_states(headers, read_conn)

        if poll_commands:
            try:
                response = self.session.get(f"{CLOUD_BASE_URL}/edge/machine-commands",
                    headers=headers, timeout=API_TIMEOUT_SECONDS)
                response.raise_for_status()
                commands = response.json().get("commands", [])
                if self._ingest_machine_commands(commands):
                    self._mark_active_poll_burst()
            except (requests.exceptions.RequestException, ValueError) as error:
                logger.warning("Cloud machine-command polling failed: %s", type(error).__name__)
                if self._handle_http_forbidden(getattr(getattr(error, "response", None), "status_code", None)):
                    return

        self._upload_machine_command_results(headers, read_conn)

    @staticmethod
    def _utc_dt(value: Any) -> Optional[datetime]:
        if isinstance(value, datetime):
            return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
        if isinstance(value, str) and value.strip():
            try:
                parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
                return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
            except ValueError:
                return None
        return None

    @classmethod
    def _utc_iso(cls, value: Any) -> Optional[str]:
        dt = cls._utc_dt(value)
        return dt.isoformat() if dt else None

    @staticmethod
    def _parse_json_obj(raw: Any) -> Dict[str, Any]:
        if isinstance(raw, dict):
            return raw
        if isinstance(raw, (bytes, bytearray)):
            raw = raw.decode("utf-8", errors="ignore")
        if isinstance(raw, str) and raw.strip():
            try:
                parsed = json.loads(raw)
                return parsed if isinstance(parsed, dict) else {}
            except Exception:
                return {}
        return {}

    @staticmethod
    def _parse_json_list(raw: Any) -> Optional[List[Dict[str, Any]]]:
        if isinstance(raw, list):
            return raw
        if isinstance(raw, str) and raw.strip():
            try:
                parsed = json.loads(raw)
                return parsed if isinstance(parsed, list) else None
            except Exception:
                return None
        return None

    def _load_recent_lpg_samples(self, cursor: Any, source_id: str, limit: int = 12) -> List[Dict[str, Any]]:
        try:
            cursor.execute(
                """SELECT recent_samples_json
                   FROM lpg_presence
                   WHERE gateway_id=%s AND source_id=%s""",
                (self.gateway_id, source_id),
            )
            pres_row = cursor.fetchone()
            if isinstance(pres_row, dict) and pres_row.get("recent_samples_json"):
                parsed = lpg_interpreter.parse_recent_lpg_samples(pres_row.get("recent_samples_json"), limit=limit)
                if parsed:
                    return parsed
        except Exception as err:
            err_code = err.args[0] if getattr(err, "args", None) else None
            if err_code != 1146:
                raise

        cursor.execute(
            """SELECT record_id, recorded_at, gateway_receipt_at, source_time_quality,
                      quality_metadata, data_payload
               FROM sensor_telemetry
               WHERE gateway_id=%s AND source_id=%s AND quarantine_reason IS NULL AND is_synced >= 0
               ORDER BY gateway_receipt_at DESC, record_id DESC
               LIMIT %s""",
            (self.gateway_id, source_id, limit),
        )
        rows = cursor.fetchall()
        samples: List[Dict[str, Any]] = []
        for row in rows:
            payload = self._parse_json_obj(row.get("data_payload"))
            quality = self._parse_json_obj(row.get("quality_metadata"))
            receipt = self._utc_dt(row.get("gateway_receipt_at"))
            source = self._utc_dt(row.get("recorded_at"))
            trusted_source = row.get("source_time_quality") in ("device_reported", "assumed_utc")
            sample_at = (
                min(source, receipt)
                if trusted_source and source and receipt and source <= receipt + timedelta(seconds=60)
                else receipt or source
            )
            voltage = lpg_interpreter.finite_float(payload.get("voltage"))
            if voltage is None:
                voltage = lpg_interpreter.finite_float(payload.get("gas_voltage_v"))
            samples.append({
                "record_id": row.get("record_id"),
                "sample_at": sample_at,
                "gross_weight_kg": lpg_interpreter.finite_float(payload.get("gross_weight_kg")),
                "weight_valid": quality.get("weight_valid") is not False and payload.get("weight_valid") is not False,
                "voltage": voltage,
            })
        return samples

    def _upload_lpg_state(self, headers: Dict[str, str]) -> None:
        if not self.gateway_id:
            return
        read_conn = self.get_state_db_connection()
        with read_conn.cursor() as cursor:
            try:
                cursor.execute(
                    """SELECT c.source_id, c.mq6_vcc_v, c.mq6_rl_kohm, c.mq6_divider_ratio,
                              c.mq6_ro_kohm, c.mq6_baseline_v, c.gas_warn_ppm, c.gas_crit_ppm,
                              c.cylinder_tare_kg, c.rated_capacity_kg, c.stability_tolerance_kg, c.updated_by,
                              c.buzzer_enabled, c.buzzer_match_branch, c.buzzer_warn_ppm, c.buzzer_crit_ppm,
                              c.buzzer_warn_v, c.buzzer_alarm_v
                       FROM lpg_node_config c
                       JOIN device_registry d
                         ON d.gateway_id=c.gateway_id AND d.source_id=c.source_id
                       WHERE c.gateway_id=%s
                         AND d.status IN ('active', 'maintenance')
                         AND d.cloud_sync_state='synced'
                       ORDER BY c.source_id ASC""",
                    (self.gateway_id,),
                )
            except Exception:
                cursor.execute(
                    """SELECT c.source_id, c.mq6_vcc_v, c.mq6_rl_kohm, c.mq6_divider_ratio,
                              c.mq6_ro_kohm, c.mq6_baseline_v, c.gas_warn_ppm, c.gas_crit_ppm,
                              c.cylinder_tare_kg, c.rated_capacity_kg, c.stability_tolerance_kg, c.updated_by
                       FROM lpg_node_config c
                       JOIN device_registry d
                         ON d.gateway_id=c.gateway_id AND d.source_id=c.source_id
                       WHERE c.gateway_id=%s
                         AND d.status IN ('active', 'maintenance')
                         AND d.cloud_sync_state='synced'
                       ORDER BY c.source_id ASC""",
                    (self.gateway_id,),
                )
            cfg_rows = cursor.fetchall()
            cursor.execute(
                """SELECT s.session_id, s.source_id, s.status, s.session_kind, s.incident_id,
                          s.started_by, s.service_note, s.started_at, s.completed_at,
                          s.completed_by, s.new_tare_kg, s.new_capacity_kg, s.verified_samples_json
                   FROM lpg_maintenance_sessions s
                   JOIN device_registry d
                     ON d.gateway_id=s.gateway_id AND d.source_id=s.source_id
                   WHERE s.gateway_id=%s AND s.status='active'
                     AND d.status IN ('active', 'maintenance')
                     AND d.cloud_sync_state='synced'
                   ORDER BY s.started_at DESC""",
                (self.gateway_id,),
            )
            active_rows = cursor.fetchall()
            cursor.execute(
                """SELECT s.session_id, s.source_id, s.status, s.session_kind, s.incident_id,
                          s.started_by, s.service_note, s.started_at, s.completed_at,
                          s.completed_by, s.new_tare_kg, s.new_capacity_kg, s.verified_samples_json
                   FROM lpg_maintenance_sessions s
                   JOIN device_registry d
                     ON d.gateway_id=s.gateway_id AND d.source_id=s.source_id
                   WHERE s.gateway_id=%s AND s.status != 'active'
                     AND d.status IN ('active', 'maintenance')
                     AND d.cloud_sync_state='synced'
                   ORDER BY s.started_at DESC
                   LIMIT 20""",
                (self.gateway_id,),
            )
            recent_rows = cursor.fetchall()

        configs: List[Dict[str, Any]] = []
        for row in cfg_rows:
            norm = lpg_interpreter.normalize_node_config(row)
            norm["source_id"] = row["source_id"]
            if row.get("updated_by") is not None:
                norm["updated_by"] = str(row["updated_by"])[:80]
            configs.append(norm)

        sessions_by_id: Dict[str, Dict[str, Any]] = {}
        active_source_ids: List[str] = []
        for row in [*active_rows, *recent_rows]:
            sid = str(row["session_id"])
            if row.get("status") == "active" and row["source_id"] not in active_source_ids:
                active_source_ids.append(row["source_id"])
            if sid in sessions_by_id:
                continue
            started_iso = self._utc_iso(row.get("started_at"))
            if not started_iso:
                continue
            sessions_by_id[sid] = {
                "session_id": sid,
                "source_id": row["source_id"],
                "status": row["status"],
                "session_kind": str(row.get("session_kind") or "tank_swap"),
                "incident_id": str(row["incident_id"]) if row.get("incident_id") else None,
                "started_by": str(row.get("started_by") or "Local staff")[:80],
                "service_note": str(row["service_note"])[:240] if row.get("service_note") else None,
                "started_at": started_iso,
                "completed_at": self._utc_iso(row.get("completed_at")),
                "completed_by": str(row["completed_by"])[:80] if row.get("completed_by") else None,
                "new_tare_kg": lpg_interpreter.finite_float(row.get("new_tare_kg")),
                "new_capacity_kg": lpg_interpreter.finite_float(row.get("new_capacity_kg")),
                "verified_samples": self._parse_json_list(row.get("verified_samples_json")),
            }

        payload = {
            "configs": configs,
            "sessions": list(sessions_by_id.values()),
            "active_source_ids": sorted(active_source_ids),
        }
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
        digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        if digest == self.last_lpg_state_digest:
            return
        try:
            response = self.session.post(
                f"{CLOUD_BASE_URL}/edge/lpg-state",
                headers=headers,
                json=payload,
                timeout=API_TIMEOUT_SECONDS,
            )
            if response.status_code == 200:
                self.last_lpg_state_digest = digest
            else:
                logger.warning("LPG state sync returned HTTP %s", response.status_code)
        except (requests.exceptions.RequestException, ValueError) as error:
            logger.warning("LPG state sync failed: %s", type(error).__name__)

    def sync_lpg_presence(self) -> int:
        """Push throttled live LPG snapshots so cloud lpg_latest stays fresh without telemetry bloat."""
        if self.status != "active" or not self.gateway_id or not self.credential:
            return 0
        try:
            read_conn = self.get_state_db_connection()
            with read_conn.cursor() as cursor:
                cursor.execute(
                    """SELECT p.source_id, p.boot_id, p.sequence, p.source_kind, p.source_time_quality,
                              p.recorded_at, p.gateway_receipt_at, p.data_payload, p.quality_metadata,
                              p.recent_samples_json
                       FROM lpg_presence p
                       JOIN device_registry d
                         ON d.gateway_id=p.gateway_id AND d.source_id=p.source_id
                       WHERE p.gateway_id=%s
                         AND d.device_type='lpg_edge_node'
                         AND d.status IN ('active', 'maintenance')
                         AND d.cloud_sync_state='synced'
                         AND p.gateway_receipt_at >= UTC_TIMESTAMP(6) - INTERVAL 120 SECOND""",
                    (self.gateway_id,),
                )
                rows = cursor.fetchall()
        except Exception as err:
            err_code = err.args[0] if getattr(err, "args", None) else None
            if err_code == 1146:
                return 0
            logger.warning("LPG presence query failed: %s", type(err).__name__)
            return 0

        if not rows:
            return 0

        now_utc = datetime.now(timezone.utc)
        min_push_interval = max(5, int(os.getenv("LPG_PRESENCE_PUSH_INTERVAL_SECONDS", "30")))
        min_shift_interval = max(5, int(os.getenv("LPG_PRESENCE_SHIFT_MIN_INTERVAL_SECONDS", "10")))
        to_send: List[Tuple[str, Dict[str, Any], Dict[str, Any]]] = []
        for row in rows:
            src = row["source_id"]
            boot = str(row["boot_id"])
            seq = int(row["sequence"])
            payload_obj = self._parse_json_obj(row.get("data_payload"))
            quality_obj = self._parse_json_obj(row.get("quality_metadata"))
            stq = str(row.get("source_time_quality") or quality_obj.get("source_time_quality") or "unknown")
            quality_wire = {**quality_obj, "source_time_quality": stq}

            prev = self.last_lpg_presence_push.get(src)
            if prev and prev.get("boot_id") == boot and prev.get("sequence") == seq:
                continue

            mode_changed = prev is None or (
                prev.get("operating_mode") != quality_wire.get("operating_mode")
                or prev.get("gas_condition") != quality_wire.get("gas_condition")
                or prev.get("maintenance_mode") != quality_wire.get("maintenance_mode")
            )
            elapsed_s = (now_utc - prev["pushed_at"]).total_seconds() if prev is not None else float("inf")
            curr_weight = lpg_interpreter.finite_float(payload_obj.get("gross_weight_kg"))
            curr_volt = lpg_interpreter.finite_float(payload_obj.get("voltage"))
            value_shifted = prev is not None and elapsed_s >= min_shift_interval and (
                (curr_weight is not None and prev.get("weight") is not None and abs(curr_weight - prev["weight"]) >= lpg_interpreter.DEFAULT_DEADBAND_WEIGHT_KG)
                or (curr_volt is not None and prev.get("voltage") is not None and abs(curr_volt - prev["voltage"]) >= lpg_interpreter.DEFAULT_DEADBAND_VOLTAGE_V)
            )
            elapsed_ok = prev is None or elapsed_s >= min_push_interval
            if not (mode_changed or value_shifted or elapsed_ok):
                continue

            recent_list = self._parse_json_list(row.get("recent_samples_json")) or []
            if recent_list:
                quality_wire["recent_samples"] = [
                    {
                        "sample_at": s.get("sample_at"),
                        "gross_weight_kg": s.get("gross_weight_kg"),
                        "weight_valid": s.get("weight_valid", True),
                    }
                    for s in recent_list[:6]
                    if isinstance(s, dict)
                ]

            receipt_iso = self._utc_iso(row.get("gateway_receipt_at")) or now_utc.isoformat()
            recorded_iso = self._utc_iso(row.get("recorded_at"))
            det_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"lpg-presence:{self.gateway_id}:{src}:{boot}:{seq}"))
            wire_item = {
                "record_id": det_id,
                "source_id": src,
                "source_kind": row.get("source_kind") or "physical",
                "boot_id": boot,
                "sequence": seq,
                "gateway_receipt_at": receipt_iso,
                "source_recorded_at": recorded_iso,
                "payload": payload_obj,
                "quality": quality_wire,
            }
            meta = {
                "boot_id": boot,
                "sequence": seq,
                "pushed_at": now_utc,
                "operating_mode": quality_wire.get("operating_mode"),
                "gas_condition": quality_wire.get("gas_condition"),
                "maintenance_mode": quality_wire.get("maintenance_mode"),
                "weight": curr_weight,
                "voltage": curr_volt,
            }
            to_send.append((src, wire_item, meta))

        if not to_send:
            return 0

        try:
            response = self.session.post(
                f"{CLOUD_BASE_URL}/edge/lpg-presence",
                headers={"Authorization": f"Bearer {self.credential}"},
                json={"gateway_id": self.gateway_id, "nodes": [item for _, item, _ in to_send]},
                timeout=API_TIMEOUT_SECONDS,
            )
            if response.status_code == 200:
                for src, _, meta in to_send:
                    self.last_lpg_presence_push[src] = meta
                self.last_empty_sync_heartbeat_at = time.monotonic()
                return len(to_send)
            logger.warning("LPG presence sync returned HTTP %s", response.status_code)
            self._handle_http_forbidden(response.status_code)
            return 0
        except (requests.exceptions.RequestException, ValueError) as error:
            logger.warning("LPG presence sync failed: %s", type(error).__name__)
            return 0

    def _dispatch_zero_empty_scale_mqtt(
        self, source_id: str, command_id: str, timeout_seconds: float = 6.0
    ) -> Tuple[str, Optional[str], Dict[str, Any]]:
        """Publish non-retained zero-tare request and wait for correlated ESP32 telemetry ACK."""
        if mqtt is None:
            return "failed", "MQTT client unavailable on gateway", {}

        broker = os.getenv("MQTT_BROKER", os.getenv("SPINSENSE_MQTT_HOST", "10.42.0.1"))
        port = int(os.getenv("MQTT_PORT", "1883"))
        username = os.getenv("MQTT_USERNAME", "")
        password = os.getenv("MQTT_PASSWORD", "")

        ack_event = threading.Event()
        ack_payload: Dict[str, Any] = {}
        connected_event = threading.Event()
        sub_topic = f"local/devices/{source_id}/telemetry"
        pub_topic = f"local/devices/{source_id}/mode"

        try:
            client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        except AttributeError:
            client = mqtt.Client()

        if username:
            client.username_pw_set(username, password)

        def on_connect(cli, userdata, flags, rc, *args):
            code = getattr(rc, "value", rc)
            if code == 0:
                cli.subscribe(sub_topic, qos=1)
                connected_event.set()

        def on_message(cli, userdata, msg):
            if msg.topic != sub_topic:
                return
            try:
                parsed = json.loads(msg.payload.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                return
            if not isinstance(parsed, dict) or parsed.get("tare_ack") != command_id:
                return
            data = parsed.get("data") if isinstance(parsed.get("data"), dict) else {}
            ack_payload.clear()
            if "scale_offset" in parsed:
                ack_payload["scale_offset"] = parsed.get("scale_offset")
            elif "scale_offset" in data:
                ack_payload["scale_offset"] = data.get("scale_offset")
            gross = lpg_interpreter.finite_float(data.get("gross_weight_kg"))
            if gross is not None:
                ack_payload["gross_weight_kg"] = gross
            ack_event.set()

        client.on_connect = on_connect
        client.on_message = on_message

        try:
            client.connect(broker, port, keepalive=15)
            client.loop_start()
            if not connected_event.wait(timeout=2.0):
                return "failed", "Could not connect to gateway MQTT broker", {}
            wire_cmd = json.dumps({"tare": True, "tare_request_id": command_id}, separators=(",", ":"))
            info = client.publish(pub_topic, wire_cmd, qos=1, retain=False)
            info.wait_for_publish(timeout=2.0)
            if self.branch_id:
                client.publish(
                    f"branches/{self.branch_id}/devices/{source_id}/mode",
                    wire_cmd,
                    qos=1,
                    retain=False,
                )
            if ack_event.wait(timeout=max(1.0, float(timeout_seconds))):
                return "succeeded", None, ack_payload
            return (
                "failed",
                "LPG node did not confirm zero-scale tare; verify Wi-Fi, MQTT, and HX711 connection.",
                {},
            )
        except Exception as err:
            logger.warning("Zero-scale MQTT dispatch error: %s", type(err).__name__)
            return "failed", f"Zero-scale MQTT error ({type(err).__name__})", {}
        finally:
            try:
                client.loop_stop()
            except Exception:
                pass
            try:
                client.disconnect()
            except Exception:
                pass

    def _dispatch_buzzer_mqtt(
        self,
        source_id: str,
        wire_fields: Dict[str, Any],
        command_id: str,
        timeout_seconds: float = 12.0,
    ) -> Tuple[str, Optional[str], Dict[str, Any]]:
        if mqtt is None:
            return "failed", "MQTT client library is unavailable on gateway", {}
        broker = os.getenv("MQTT_BROKER", os.getenv("SPINSENSE_MQTT_HOST", "10.42.0.1"))
        port = int(os.getenv("MQTT_PORT", "1883"))
        username = os.getenv("MQTT_USERNAME", "")
        password = os.getenv("MQTT_PASSWORD", "")

        ack_event = threading.Event()
        ack_payload: Dict[str, Any] = {}
        connected_event = threading.Event()
        sub_topic = f"local/devices/{source_id}/telemetry"
        pub_topic = f"local/devices/{source_id}/mode"

        try:
            client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        except AttributeError:
            client = mqtt.Client()

        if username:
            client.username_pw_set(username, password)

        def on_connect(cli, userdata, flags, rc, *args):
            code = getattr(rc, "value", rc)
            if code == 0:
                cli.subscribe(sub_topic, qos=1)
                connected_event.set()

        def on_message(cli, userdata, msg):
            if msg.topic != sub_topic:
                return
            try:
                parsed = json.loads(msg.payload.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                return
            if not isinstance(parsed, dict) or parsed.get("buzzer_ack") != command_id:
                return
            ack_payload.clear()
            bz = lpg_interpreter.normalize_buzzer_telemetry(parsed.get("buzzer"))
            if bz is not None:
                ack_payload["hardware_buzzer"] = bz
            ack_event.set()

        client.on_connect = on_connect
        client.on_message = on_message

        try:
            client.connect(broker, port, keepalive=15)
            client.loop_start()
            if not connected_event.wait(timeout=2.0):
                return "failed", "Could not connect to gateway MQTT broker", {}
            payload_obj = dict(wire_fields)
            payload_obj["buzzer_request_id"] = command_id
            wire_cmd = json.dumps(payload_obj, separators=(",", ":"))
            info = client.publish(pub_topic, wire_cmd, qos=1, retain=False)
            info.wait_for_publish(timeout=2.0)
            if self.branch_id:
                client.publish(
                    f"branches/{self.branch_id}/devices/{source_id}/mode",
                    wire_cmd,
                    qos=1,
                    retain=False,
                )
            if ack_event.wait(timeout=max(1.0, float(timeout_seconds))):
                return "succeeded", None, ack_payload
            return (
                "failed",
                "LPG node did not confirm buzzer command; verify Wi-Fi, MQTT, and firmware.",
                {},
            )
        except Exception as err:
            logger.warning("Buzzer MQTT dispatch error: %s", type(err).__name__)
            return "failed", f"Buzzer MQTT error ({type(err).__name__})", {}
        finally:
            try:
                client.loop_stop()
            except Exception:
                pass
            try:
                client.disconnect()
            except Exception:
                pass

    def _execute_lpg_command(
        self, command: Dict[str, Any]
    ) -> Tuple[str, Optional[str], Dict[str, Any]]:
        source_id = str(command["source_id"])
        action = str(command["action"])
        args = command.get("arguments") or {}
        conn = self.get_db_connection()
        try:
            with conn.cursor() as cursor:
                cursor.execute(
                    """SELECT source_id, capacity_kg
                       FROM device_registry
                       WHERE gateway_id=%s AND source_id=%s
                         AND device_type='lpg_edge_node'
                         AND status IN ('active', 'maintenance')""",
                    (self.gateway_id, source_id),
                )
                device = cursor.fetchone()
                if not device:
                    conn.rollback()
                    return "failed", "Approved LPG node not found on gateway", {}

                try:
                    cursor.execute(
                        """SELECT mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio, mq6_ro_kohm,
                                  mq6_baseline_v, gas_warn_ppm, gas_crit_ppm,
                                  cylinder_tare_kg, rated_capacity_kg, stability_tolerance_kg,
                                  buzzer_enabled, buzzer_match_branch, buzzer_warn_ppm, buzzer_crit_ppm,
                                  buzzer_warn_v, buzzer_alarm_v
                           FROM lpg_node_config
                           WHERE gateway_id=%s AND source_id=%s""",
                        (self.gateway_id, source_id),
                    )
                except Exception:
                    cursor.execute(
                        """SELECT mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio, mq6_ro_kohm,
                                  mq6_baseline_v, gas_warn_ppm, gas_crit_ppm,
                                  cylinder_tare_kg, rated_capacity_kg, stability_tolerance_kg
                           FROM lpg_node_config
                           WHERE gateway_id=%s AND source_id=%s""",
                        (self.gateway_id, source_id),
                    )
                cfg_row = cursor.fetchone()
                cfg = lpg_interpreter.normalize_node_config(cfg_row)

                cursor.execute(
                    """SELECT session_id, session_kind, incident_id, started_by, service_note, started_at
                       FROM lpg_maintenance_sessions
                       WHERE gateway_id=%s AND source_id=%s AND status='active'
                       ORDER BY started_at DESC
                       LIMIT 1""",
                    (self.gateway_id, source_id),
                )
                active = cursor.fetchone()

                if action in {"start_tank_swap", "start_maintenance"}:
                    if active:
                        conn.rollback()
                        return (
                            "succeeded",
                            "Maintenance mode already active",
                            {
                                "session_id": active["session_id"],
                                "session_kind": active.get("session_kind") or "tank_swap",
                                "incident_id": active.get("incident_id"),
                                "started_by": active.get("started_by"),
                                "service_note": active.get("service_note"),
                                "started_at": self._utc_iso(active.get("started_at")),
                            },
                        )
                    session_id = str(uuid.uuid4())
                    started_by = str(args.get("started_by") or "Operator").strip()[:80] or "Operator"
                    note_raw = args.get("service_note")
                    service_note = str(note_raw).strip()[:240] if isinstance(note_raw, str) and note_raw.strip() else None
                    raw_kind = str(args.get("session_kind") or ("tank_swap" if action == "start_tank_swap" else "maintenance")).strip()
                    session_kind = raw_kind if raw_kind in {"tank_swap", "maintenance", "incident_inspection"} else "maintenance"
                    raw_inc = args.get("incident_id")
                    incident_id = str(raw_inc).strip()[:36] if isinstance(raw_inc, str) and raw_inc.strip() else None
                    started_at = datetime.now(timezone.utc)
                    cursor.execute(
                        """INSERT INTO lpg_maintenance_sessions
                           (session_id, gateway_id, source_id, status, session_kind, incident_id, started_by, service_note, started_at)
                           VALUES (%s, %s, %s, 'active', %s, %s, %s, %s, %s)""",
                        (
                            session_id,
                            self.gateway_id,
                            source_id,
                            session_kind,
                            incident_id,
                            started_by,
                            service_note,
                            started_at.replace(tzinfo=None),
                        ),
                    )
                    conn.commit()
                    self.last_lpg_state_digest = None
                    return (
                        "succeeded",
                        None,
                        {
                            "session_id": session_id,
                            "session_kind": session_kind,
                            "incident_id": incident_id,
                            "started_by": started_by,
                            "service_note": service_note,
                            "started_at": started_at.isoformat(),
                        },
                    )

                if action == "complete_maintenance":
                    if not active:
                        conn.rollback()
                        return "failed", "Maintenance session is not active on gateway", {}
                    completed_by = str(args.get("completed_by") or "Operator").strip()[:80] or "Operator"
                    completed_at = datetime.now(timezone.utc)
                    cursor.execute(
                        """UPDATE lpg_maintenance_sessions
                           SET status='completed',
                               completed_at=%s,
                               completed_by=%s
                           WHERE session_id=%s AND status='active'""",
                        (
                            completed_at.replace(tzinfo=None),
                            completed_by,
                            active["session_id"],
                        ),
                    )
                    conn.commit()
                    self.last_lpg_state_digest = None
                    return (
                        "succeeded",
                        None,
                        {
                            "session_id": active["session_id"],
                            "completed_by": completed_by,
                            "completed_at": completed_at.isoformat(),
                        },
                    )

                if action == "complete_tank_swap":
                    if not active:
                        conn.rollback()
                        return "failed", "Tank swap session is not active on gateway", {}
                    samples = self._load_recent_lpg_samples(cursor, source_id, limit=12)
                    stability = lpg_interpreter.evaluate_swap_stability(
                        samples, tolerance_kg=cfg["stability_tolerance_kg"]
                    )
                    if not stability.get("stable"):
                        conn.rollback()
                        return (
                            "failed",
                            str(stability.get("reason") or "Scale reading is not stable yet")[:240],
                            {"stability": stability},
                        )
                    arg_tare = lpg_interpreter.finite_float(args.get("tare_kg")) if args.get("tare_kg") is not None else None
                    arg_cap = (
                        lpg_interpreter.finite_float(args.get("rated_capacity_kg"))
                        if args.get("rated_capacity_kg") is not None
                        else None
                    )
                    tare_kg = arg_tare if arg_tare is not None else cfg["cylinder_tare_kg"]
                    rated_capacity_kg = (
                        arg_cap
                        if arg_cap is not None
                        else (
                            cfg["rated_capacity_kg"]
                            or lpg_interpreter.finite_float(device.get("capacity_kg"))
                            or 14.0
                        )
                    )
                    if tare_kg is not None and tare_kg < 0:
                        conn.rollback()
                        return "failed", "Cylinder tare weight cannot be negative", {}
                    if rated_capacity_kg is None or rated_capacity_kg <= 0:
                        conn.rollback()
                        return "failed", "Rated capacity must be positive", {}

                    completed_by = str(args.get("completed_by") or "Operator").strip()[:80] or "Operator"
                    completed_at = datetime.now(timezone.utc)
                    verified_samples = stability.get("samples", [])
                    cursor.execute(
                        """UPDATE lpg_maintenance_sessions
                           SET status='completed',
                               completed_at=%s,
                               completed_by=%s,
                               new_tare_kg=%s,
                               new_capacity_kg=%s,
                               verified_samples_json=%s
                           WHERE session_id=%s AND status='active'""",
                        (
                            completed_at.replace(tzinfo=None),
                            completed_by,
                            tare_kg,
                            rated_capacity_kg,
                            json.dumps(verified_samples),
                            active["session_id"],
                        ),
                    )
                    cursor.execute(
                        """INSERT INTO lpg_node_config
                           (gateway_id, source_id, mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio,
                            mq6_ro_kohm, mq6_baseline_v, gas_warn_ppm, gas_crit_ppm,
                            cylinder_tare_kg, rated_capacity_kg, stability_tolerance_kg, updated_by)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                           ON DUPLICATE KEY UPDATE
                             cylinder_tare_kg=VALUES(cylinder_tare_kg),
                             rated_capacity_kg=VALUES(rated_capacity_kg),
                             updated_by=VALUES(updated_by)""",
                        (
                            self.gateway_id,
                            source_id,
                            cfg["mq6_vcc_v"],
                            cfg["mq6_rl_kohm"],
                            cfg["mq6_divider_ratio"],
                            cfg["mq6_ro_kohm"],
                            cfg["mq6_baseline_v"],
                            cfg["gas_warn_ppm"],
                            cfg["gas_crit_ppm"],
                            tare_kg,
                            rated_capacity_kg,
                            cfg["stability_tolerance_kg"],
                            completed_by,
                        ),
                    )
                    cursor.execute(
                        "UPDATE device_registry SET capacity_kg=%s WHERE gateway_id=%s AND source_id=%s",
                        (rated_capacity_kg, self.gateway_id, source_id),
                    )
                    conn.commit()
                    self.last_lpg_state_digest = None
                    return (
                        "succeeded",
                        None,
                        {
                            "session_id": active["session_id"],
                            "completed_at": completed_at.isoformat(),
                            "completed_by": completed_by,
                            "tare_kg": tare_kg,
                            "rated_capacity_kg": rated_capacity_kg,
                            "verified_samples": verified_samples,
                            "stability": stability,
                        },
                    )

                if action == "calibrate_gas_baseline":
                    reset = args.get("reset") is True
                    save_only = args.get("save_settings_only") is True and not reset
                    updated_by = str(args.get("updated_by") or "Operator").strip()[:80] or "Operator"

                    rl_kohm = lpg_interpreter.finite_float(args.get("rl_kohm")) or cfg["mq6_rl_kohm"]
                    divider_ratio = lpg_interpreter.finite_float(args.get("divider_ratio")) or cfg["mq6_divider_ratio"]
                    vcc_v = lpg_interpreter.finite_float(args.get("vcc_v")) or cfg["mq6_vcc_v"]
                    warn_ppm = lpg_interpreter.finite_float(args.get("gas_warn_ppm")) or cfg["gas_warn_ppm"]
                    crit_ppm = lpg_interpreter.finite_float(args.get("gas_crit_ppm")) or cfg["gas_crit_ppm"]
                    if crit_ppm <= warn_ppm:
                        conn.rollback()
                        return "failed", "Critical ppm threshold must exceed warning threshold", {}

                    if reset:
                        ro_kohm = None
                        baseline_v = None
                    elif save_only:
                        baseline_v = cfg.get("mq6_baseline_v")
                        if baseline_v is not None:
                            ro_kohm = lpg_interpreter.derive_ro_from_clean_air(
                                baseline_v,
                                vcc_v=vcc_v,
                                rl_kohm=rl_kohm,
                                divider_ratio=divider_ratio,
                            )
                            if ro_kohm is None:
                                conn.rollback()
                                return "failed", "Saved baseline voltage is out of range for updated circuit settings", {}
                        else:
                            ro_kohm = cfg.get("mq6_ro_kohm")
                        if ro_kohm is None:
                            conn.rollback()
                            return "failed", "Capture a clean-air baseline before saving alert limits", {}
                    else:
                        samples = self._load_recent_lpg_samples(cursor, source_id, limit=5)
                        now_utc = datetime.now(timezone.utc)
                        latest_fresh = None
                        for sample in samples:
                            sample_at = sample.get("sample_at")
                            if (
                                isinstance(sample_at, datetime)
                                and (now_utc - sample_at).total_seconds() <= 60
                                and sample.get("voltage") is not None
                            ):
                                latest_fresh = sample
                                break
                        if latest_fresh is None:
                            conn.rollback()
                            return "failed", "Fresh valid MQ-6 voltage reading is required to capture clean-air baseline", {}
                        ro_kohm = lpg_interpreter.derive_ro_from_clean_air(
                            latest_fresh["voltage"],
                            vcc_v=vcc_v,
                            rl_kohm=rl_kohm,
                            divider_ratio=divider_ratio,
                        )
                        if ro_kohm is None:
                            conn.rollback()
                            return "failed", "MQ-6 voltage reading is out of valid sensor range", {}
                        baseline_v = round(float(latest_fresh["voltage"]), 4)

                    cursor.execute(
                        """INSERT INTO lpg_node_config
                           (gateway_id, source_id, mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio,
                            mq6_ro_kohm, mq6_baseline_v, gas_warn_ppm, gas_crit_ppm,
                            cylinder_tare_kg, rated_capacity_kg, stability_tolerance_kg, updated_by)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                           ON DUPLICATE KEY UPDATE
                             mq6_vcc_v=VALUES(mq6_vcc_v),
                             mq6_rl_kohm=VALUES(mq6_rl_kohm),
                             mq6_divider_ratio=VALUES(mq6_divider_ratio),
                             mq6_ro_kohm=VALUES(mq6_ro_kohm),
                             mq6_baseline_v=VALUES(mq6_baseline_v),
                             gas_warn_ppm=VALUES(gas_warn_ppm),
                             gas_crit_ppm=VALUES(gas_crit_ppm),
                             updated_by=VALUES(updated_by)""",
                        (
                            self.gateway_id,
                            source_id,
                            vcc_v,
                            rl_kohm,
                            divider_ratio,
                            ro_kohm,
                            baseline_v,
                            warn_ppm,
                            crit_ppm,
                            cfg["cylinder_tare_kg"],
                            cfg["rated_capacity_kg"],
                            cfg["stability_tolerance_kg"],
                            updated_by,
                        ),
                    )
                    conn.commit()
                    self.last_lpg_state_digest = None
                    return (
                        "succeeded",
                        None,
                        {
                            "mq6_vcc_v": vcc_v,
                            "mq6_rl_kohm": rl_kohm,
                            "mq6_divider_ratio": divider_ratio,
                            "mq6_ro_kohm": ro_kohm,
                            "mq6_baseline_v": baseline_v,
                            "gas_warn_ppm": warn_ppm,
                            "gas_crit_ppm": crit_ppm,
                        },
                    )

                if action == "set_tare_weight":
                    tare_kg = lpg_interpreter.finite_float(args.get("tare_kg"))
                    rated_capacity_kg = lpg_interpreter.finite_float(args.get("rated_capacity_kg"))
                    if rated_capacity_kg is None:
                        rated_capacity_kg = (
                            cfg["rated_capacity_kg"]
                            or lpg_interpreter.finite_float(device.get("capacity_kg"))
                            or 14.0
                        )
                    if tare_kg is None or tare_kg < 0.0 or tare_kg > 200.0:
                        conn.rollback()
                        return "failed", "Cylinder tare weight must be between 0 and 200 kg", {}
                    if rated_capacity_kg <= 0.0 or rated_capacity_kg > 500.0:
                        conn.rollback()
                        return "failed", "Rated capacity must be between 0.1 and 500 kg", {}
                    updated_by = str(args.get("updated_by") or "Operator").strip()[:80] or "Operator"
                    tare_rounded = round(float(tare_kg), 3)
                    cap_rounded = round(float(rated_capacity_kg), 3)

                    cursor.execute(
                        """INSERT INTO lpg_node_config
                           (gateway_id, source_id, mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio,
                            mq6_ro_kohm, mq6_baseline_v, gas_warn_ppm, gas_crit_ppm,
                            cylinder_tare_kg, rated_capacity_kg, stability_tolerance_kg, updated_by)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                           ON DUPLICATE KEY UPDATE
                             cylinder_tare_kg=VALUES(cylinder_tare_kg),
                             rated_capacity_kg=VALUES(rated_capacity_kg),
                             updated_by=VALUES(updated_by)""",
                        (
                            self.gateway_id,
                            source_id,
                            cfg["mq6_vcc_v"],
                            cfg["mq6_rl_kohm"],
                            cfg["mq6_divider_ratio"],
                            cfg["mq6_ro_kohm"],
                            cfg["mq6_baseline_v"],
                            cfg["gas_warn_ppm"],
                            cfg["gas_crit_ppm"],
                            tare_rounded,
                            cap_rounded,
                            cfg["stability_tolerance_kg"],
                            updated_by,
                        ),
                    )
                    cursor.execute(
                        "UPDATE device_registry SET capacity_kg=%s WHERE gateway_id=%s AND source_id=%s",
                        (cap_rounded, self.gateway_id, source_id),
                    )
                    conn.commit()
                    self.last_lpg_state_digest = None
                    return (
                        "succeeded",
                        None,
                        {
                            "tare_kg": tare_rounded,
                            "rated_capacity_kg": cap_rounded,
                            "updated_by": updated_by,
                        },
                    )

                if action == "zero_empty_scale":
                    if not active:
                        conn.rollback()
                        return "failed", "Put the LPG node into maintenance mode before zeroing the empty scale", {}
                    conn.rollback()
                    return self._dispatch_zero_empty_scale_mqtt(source_id, str(command["command_id"]))

                if action == "update_buzzer_settings":
                    enabled = bool(args.get("enabled", True))
                    match_branch = bool(args.get("match_branch", True))
                    warn_ppm_arg = lpg_interpreter.finite_float(args.get("warn_ppm")) if args.get("warn_ppm") is not None else None
                    crit_ppm_arg = lpg_interpreter.finite_float(args.get("crit_ppm")) if args.get("crit_ppm") is not None else None
                    updated_by = str(args.get("updated_by") or "Cloud operator")[:80]
                    if not match_branch:
                        if warn_ppm_arg is None or warn_ppm_arg <= 0 or crit_ppm_arg is None or crit_ppm_arg <= warn_ppm_arg:
                            conn.rollback()
                            return "failed", "Custom buzzer thresholds require critical PPM > warning PPM > 0", {}
                    gw_alert_row = None
                    try:
                        cursor.execute(
                            """SELECT lpg_gas_warn_ppm, lpg_gas_crit_ppm, lpg_low_warn_kg, lpg_low_crit_kg
                               FROM gateway_configuration WHERE gateway_id=%s""",
                            (self.gateway_id,),
                        )
                        grow = cursor.fetchone()
                        if isinstance(grow, dict):
                            gw_alert_row = grow
                    except Exception:
                        gw_alert_row = None

                    merged_cfg = dict(cfg)
                    merged_cfg["buzzer_enabled"] = enabled
                    merged_cfg["buzzer_match_branch"] = match_branch
                    merged_cfg["buzzer_warn_ppm"] = None if match_branch else round(warn_ppm_arg, 1)
                    merged_cfg["buzzer_crit_ppm"] = None if match_branch else round(crit_ppm_arg, 1)
                    eff_bz = lpg_interpreter.resolve_effective_buzzer_config(merged_cfg, alert_settings=gw_alert_row)
                    if enabled and eff_bz["buzzer_warn_ppm"] is not None and eff_bz["buzzer_warn_v"] is None:
                        if cfg.get("mq6_ro_kohm") is None:
                            conn.rollback()
                            return "failed", "Calibrate MQ-6 gas baseline before syncing PPM buzzer thresholds", {}
                        conn.rollback()
                        return "failed", "Computed buzzer warning voltage is outside ESP32 0.05-3.30V range", {}
                    if enabled and eff_bz["buzzer_crit_ppm"] is not None and eff_bz["buzzer_alarm_v"] is None:
                        conn.rollback()
                        return "failed", "Computed buzzer critical voltage is outside ESP32 0.05-3.30V range", {}

                    cursor.execute(
                        """INSERT INTO lpg_node_config
                           (gateway_id, source_id, mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio,
                            mq6_ro_kohm, mq6_baseline_v, gas_warn_ppm, gas_crit_ppm,
                            cylinder_tare_kg, rated_capacity_kg, stability_tolerance_kg,
                            buzzer_enabled, buzzer_match_branch, buzzer_warn_ppm, buzzer_crit_ppm,
                            buzzer_warn_v, buzzer_alarm_v, updated_by, updated_at)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,UTC_TIMESTAMP())
                           ON DUPLICATE KEY UPDATE
                             buzzer_enabled=VALUES(buzzer_enabled),
                             buzzer_match_branch=VALUES(buzzer_match_branch),
                             buzzer_warn_ppm=VALUES(buzzer_warn_ppm),
                             buzzer_crit_ppm=VALUES(buzzer_crit_ppm),
                             buzzer_warn_v=VALUES(buzzer_warn_v),
                             buzzer_alarm_v=VALUES(buzzer_alarm_v),
                             updated_by=VALUES(updated_by),
                             updated_at=UTC_TIMESTAMP()""",
                        (
                            self.gateway_id,
                            source_id,
                            cfg["mq6_vcc_v"],
                            cfg["mq6_rl_kohm"],
                            cfg["mq6_divider_ratio"],
                            cfg["mq6_ro_kohm"],
                            cfg["mq6_baseline_v"],
                            cfg["gas_warn_ppm"],
                            cfg["gas_crit_ppm"],
                            cfg["cylinder_tare_kg"],
                            cfg["rated_capacity_kg"],
                            cfg["stability_tolerance_kg"],
                            1 if eff_bz["buzzer_enabled"] else 0,
                            1 if eff_bz["buzzer_match_branch"] else 0,
                            None if eff_bz["buzzer_match_branch"] else eff_bz["buzzer_warn_ppm"],
                            None if eff_bz["buzzer_match_branch"] else eff_bz["buzzer_crit_ppm"],
                            eff_bz["buzzer_warn_v"],
                            eff_bz["buzzer_alarm_v"],
                            updated_by,
                        ),
                    )
                    conn.commit()
                    self.last_lpg_state_digest = None
                    mqtt_status, mqtt_reason, ack_info = self._dispatch_buzzer_mqtt(
                        source_id,
                        {
                            "buzzer_enabled": eff_bz["buzzer_enabled"],
                            "buzzer_warn_v": eff_bz["wire_warn_v"],
                            "buzzer_alarm_v": eff_bz["wire_alarm_v"],
                        },
                        str(command["command_id"]),
                    )
                    result_obj = {
                        "buzzer_enabled": eff_bz["buzzer_enabled"],
                        "buzzer_match_branch": eff_bz["buzzer_match_branch"],
                        "buzzer_warn_ppm": None if eff_bz["buzzer_match_branch"] else eff_bz["buzzer_warn_ppm"],
                        "buzzer_crit_ppm": None if eff_bz["buzzer_match_branch"] else eff_bz["buzzer_crit_ppm"],
                        "buzzer_warn_v": eff_bz["buzzer_warn_v"],
                        "buzzer_alarm_v": eff_bz["buzzer_alarm_v"],
                        "updated_by": updated_by,
                    }
                    result_obj.update(ack_info)
                    if mqtt_status != "succeeded":
                        return "failed", mqtt_reason, result_obj
                    return "succeeded", None, result_obj

                if action == "test_buzzer":
                    mode = str(args.get("mode") or "chirp").strip().lower()
                    if mode not in {"chirp", "warning", "alarm", "stop"}:
                        conn.rollback()
                        return "failed", f"Unsupported buzzer test mode: {mode}", {}
                    duration_raw = lpg_interpreter.finite_float(args.get("duration_ms"))
                    duration_ms = int(max(500, min(5000, duration_raw if duration_raw is not None else 2000)))
                    conn.rollback()
                    wire_fields: Dict[str, Any] = {"buzzer_test": mode}
                    if mode == "alarm":
                        wire_fields["buzzer_test_ms"] = duration_ms
                    return self._dispatch_buzzer_mqtt(
                        source_id,
                        wire_fields,
                        str(command["command_id"]),
                    )

                conn.rollback()
                return "failed", f"Unsupported LPG action: {action}", {}
        except Exception as err:
            if conn and conn.open:
                conn.rollback()
            logger.warning("LPG command execution error (%s): %s", action, type(err).__name__)
            return "failed", f"Gateway execution error ({type(err).__name__})", {}

    def _apply_cloud_alert_settings(self, alert_settings: Any) -> None:
        if not self.gateway_id:
            return
        if isinstance(alert_settings, list):
            item = next((x for x in alert_settings if isinstance(x, dict)), None)
        elif isinstance(alert_settings, dict):
            item = alert_settings
        else:
            item = None
        if not isinstance(item, dict):
            return

        warn_ppm = lpg_interpreter.finite_float(item.get("gas_warn_ppm"))
        crit_ppm = lpg_interpreter.finite_float(item.get("gas_crit_ppm"))
        warn_kg = lpg_interpreter.finite_float(item.get("low_lpg_warn_kg"))
        crit_kg = lpg_interpreter.finite_float(item.get("low_lpg_crit_kg"))
        if warn_ppm is None or warn_ppm <= 0 or crit_ppm is None or crit_ppm <= warn_ppm:
            return
        if warn_kg is not None and warn_kg <= 0:
            warn_kg = None
        if crit_kg is not None and (crit_kg < 0 or (warn_kg is not None and crit_kg >= warn_kg)):
            crit_kg = None

        conn = self.get_state_db_connection()
        try:
            with conn.cursor() as cursor:
                cursor.execute(
                    """SELECT lpg_gas_warn_ppm, lpg_gas_crit_ppm, lpg_low_warn_kg, lpg_low_crit_kg
                       FROM gateway_configuration
                       WHERE gateway_id=%s""",
                    (self.gateway_id,),
                )
                existing = cursor.fetchone()
                def _same(a: Any, b: Any, digits: int) -> bool:
                    fa = lpg_interpreter.finite_float(a)
                    fb = lpg_interpreter.finite_float(b)
                    if fa is None and fb is None:
                        return True
                    if fa is None or fb is None:
                        return False
                    return round(fa, digits) == round(fb, digits)

                if isinstance(existing, dict) and (
                    _same(existing.get("lpg_gas_warn_ppm"), warn_ppm, 1)
                    and _same(existing.get("lpg_gas_crit_ppm"), crit_ppm, 1)
                    and _same(existing.get("lpg_low_warn_kg"), warn_kg, 2)
                    and _same(existing.get("lpg_low_crit_kg"), crit_kg, 2)
                ):
                    return
                cursor.execute(
                    """UPDATE gateway_configuration
                       SET lpg_gas_warn_ppm=%s, lpg_gas_crit_ppm=%s,
                           lpg_low_warn_kg=%s, lpg_low_crit_kg=%s,
                           updated_at=UTC_TIMESTAMP()
                       WHERE gateway_id=%s""",
                    (warn_ppm, crit_ppm, warn_kg, crit_kg, self.gateway_id),
                )
            conn.commit()
            self.last_lpg_state_digest = None
        except Exception as err:
            conn.rollback()
            logger.warning("Failed to apply cloud LPG alert settings locally: %s", type(err).__name__)

    def _process_lpg_commands(self, headers: Dict[str, str], commands: Any) -> bool:
        if not isinstance(commands, list) or len(commands) > 20:
            raise ValueError("Invalid cloud LPG command batch")

        any_executed = False
        for command in commands:
            try:
                command_id = str(uuid.UUID(command["command_id"]))
                source_id = str(command["source_id"])
                action = str(command["action"])
                arguments = command["arguments"]
                expires_at = datetime.fromisoformat(str(command["expires_at"]).replace("Z", "+00:00"))
                if (
                    expires_at.tzinfo is None
                    or expires_at <= datetime.now(timezone.utc)
                    or action not in {
                        "start_tank_swap",
                        "complete_tank_swap",
                        "calibrate_gas_baseline",
                        "set_tare_weight",
                        "zero_empty_scale",
                        "start_maintenance",
                        "complete_maintenance",
                        "update_buzzer_settings",
                        "test_buzzer",
                    }
                    or not isinstance(arguments, dict)
                ):
                    continue
            except (KeyError, TypeError, ValueError):
                logger.warning("Rejected invalid cloud LPG command envelope")
                continue

            status, reason, result_payload = self._execute_lpg_command(
                {
                    "command_id": command_id,
                    "source_id": source_id,
                    "action": action,
                    "arguments": arguments,
                }
            )
            any_executed = True
            try:
                self.session.post(
                    f"{CLOUD_BASE_URL}/edge/lpg-command-results",
                    headers=headers,
                    timeout=API_TIMEOUT_SECONDS,
                    json={
                        "command_id": command_id,
                        "status": status,
                        "reason": reason,
                        "result_payload": result_payload,
                    },
                )
            except requests.exceptions.RequestException:
                logger.warning("Cloud LPG command result delivery failed")

        if any_executed:
            self._upload_lpg_state(headers)
            self._mark_active_poll_burst()
        return any_executed

    def sync_lpg_operations(self, *, poll_commands: bool = True):
        """Upload Pi LPG maintenance/config state and execute cloud tank-swap / calibration commands."""
        if self.status != "active" or not self.credential:
            return
        headers = {"Authorization": f"Bearer {self.credential}"}
        self._upload_lpg_state(headers)

        if not poll_commands:
            return

        try:
            response = self.session.get(
                f"{CLOUD_BASE_URL}/edge/lpg-commands",
                headers=headers,
                timeout=API_TIMEOUT_SECONDS,
            )
            response.raise_for_status()
            payload = response.json()
            commands = payload.get("commands", []) if isinstance(payload, dict) else []
            if isinstance(payload, dict) and payload.get("alert_settings"):
                self._apply_cloud_alert_settings(payload.get("alert_settings"))
            self._process_lpg_commands(headers, commands)
        except (requests.exceptions.RequestException, ValueError) as error:
            logger.warning("Cloud LPG command polling failed: %s", type(error).__name__)
            self._handle_http_forbidden(getattr(getattr(error, "response", None), "status_code", None))
            return

    def poll_combined_commands(self) -> bool:
        """Poll machine + LPG commands and alert settings in one request. Returns False to fall back."""
        if self.status != "active" or not self.credential or not self._combined_poll_supported:
            return False
        headers = {"Authorization": f"Bearer {self.credential}"}
        try:
            response = self.session.post(
                f"{CLOUD_BASE_URL}/edge/poll",
                headers=headers,
                json={
                    "alert_settings_digest": self.last_alert_settings_digest,
                    "config_revision": self.config_revision,
                },
                timeout=API_TIMEOUT_SECONDS,
            )
            if response.status_code in (404, 405):
                logger.info("Cloud does not expose /edge/poll yet (HTTP %s); falling back to legacy endpoints.", response.status_code)
                self._combined_poll_supported = False
                return False
            if response.status_code == 403:
                self._handle_http_forbidden(response.status_code)
                return True
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, dict):
                raise ValueError("Invalid /edge/poll payload")
        except (requests.exceptions.RequestException, ValueError) as error:
            logger.warning("Combined cloud poll failed: %s", type(error).__name__)
            self._handle_http_forbidden(getattr(getattr(error, "response", None), "status_code", None))
            return True

        self.last_empty_sync_heartbeat_at = time.monotonic()

        digest = payload.get("alert_settings_digest")
        if payload.get("alert_settings"):
            self._apply_cloud_alert_settings(payload.get("alert_settings"))
        if isinstance(digest, str) and digest:
            self.last_alert_settings_digest = digest

        revision = payload.get("config_revision")
        if isinstance(revision, int) and revision > self.config_revision:
            self.sync_device_config()

        got_machine = False
        got_lpg = False
        try:
            got_machine = self._ingest_machine_commands(payload.get("machine_commands", []))
        except ValueError:
            logger.warning("Rejected invalid machine_commands in /edge/poll response")
        try:
            got_lpg = self._process_lpg_commands(headers, payload.get("lpg_commands", []))
        except ValueError:
            logger.warning("Rejected invalid lpg_commands in /edge/poll response")

        if got_machine or got_lpg:
            self._mark_active_poll_burst()
        return True

    def _init_http_session(self) -> Any:
        if requests is None:
            return None
        session = requests.Session()
        retries = Retry(
            total=2,
            backoff_factor=0.5,
            status_forcelist=[502, 503, 504],
            raise_on_status=False,
        )
        adapter = HTTPAdapter(max_retries=retries, pool_connections=5, pool_maxsize=10)
        session.mount("https://", adapter)
        session.mount("http://", adapter)
        return session

    @staticmethod
    def _connect_db(autocommit: bool) -> Any:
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
        if self.connection is None or not self.connection.open:
            self.connection = self._connect_db(autocommit=False)
        else:
            self.connection.ping(reconnect=True)
        return self.connection

    def get_state_db_connection(self) -> Any:
        """Read pairing state outside the write connection's transaction snapshot."""
        if self.state_connection is None or not self.state_connection.open:
            self.state_connection = self._connect_db(autocommit=True)
        else:
            self.state_connection.ping(reconnect=True)
        return self.state_connection

    def refresh_gateway_state(self):
        """Loads credentials from disk and pairing state from MariaDB."""
        prev_gw_id = self.gateway_id
        prev_status = self.status
        creds = gateway_config.get_stored_gateway_credentials()
        if creds:
            self.gateway_id, self.credential = creds
        else:
            self.gateway_id, self.credential = None, None

        conn = self.get_state_db_connection()
        state = gateway_config.load_gateway_db_state(conn, self.gateway_id)
        self.status = state.get("status", "unpaired")
        self.branch_id = state.get("branch_id")
        self.config_revision = state.get("config_revision", 1)
        if self.gateway_id != prev_gw_id or (prev_status == "active" and self.status != "active"):
            self._clear_sync_caches()
        if self.status == "active" and not self.credential:
            raise RuntimeError("Active gateway credential file is missing")

    def refresh_cloud_gateway_status(self) -> bool:
        """Polls cloud status to detect activation, replacement, or revocation."""
        if not self.credential:
            return False

        try:
            url = f"{CLOUD_BASE_URL}/edge/claim-status"
            res = self.session.get(
                url,
                headers={"Authorization": f"Bearer {self.credential}"},
                timeout=5,
            )
            if res.status_code == 200:
                data = res.json()
                if data.get("status") == "active":
                    if self.status != "active":
                        logger.info("Gateway confirmed active in cloud; updating local state.")
                    conn = self.get_db_connection()
                    gateway_config.save_gateway_db_state(
                        conn,
                        self.gateway_id,
                        data.get("organization_id"),
                        data.get("branch_id"),
                        "active",
                        data.get("config_revision", 1),
                    )
                    self.status = "active"
                    self.branch_id = data.get("branch_id")
                    self.config_revision = data.get("config_revision", 1)
                    self.sync_local_devices()
                    self.sync_device_config()
                    return True
                if data.get("status") in {"expired", "revoked", "replaced"}:
                    conn = self.get_db_connection()
                    gateway_config.save_gateway_db_state(
                        conn, self.gateway_id, data.get("organization_id"),
                        data.get("branch_id"), data["status"], self.config_revision
                    )
                    self.status = data["status"]
                    self._clear_sync_caches()
                    logger.warning("Gateway is %s in cloud; stopping operational sync.", self.status)
        except Exception as e:
            logger.debug("Claim status poll failed: %s", e)
        return False

    def sync_local_devices(self) -> int:
        """Uploads locally Pi-commissioned devices (cloud_sync_state='pending_sync') to cloud."""
        if self.status != "active" or not self.gateway_id or not self.credential:
            return 0
        try:
            read_conn = self.get_state_db_connection()
            with read_conn.cursor() as cursor:
                cursor.execute(
                    """SELECT source_id, device_type, source_kind, label, capacity_kg, capabilities
                       FROM device_registry
                       WHERE gateway_id=%s
                         AND status IN ('active', 'maintenance')
                         AND cloud_sync_state='pending_sync'
                       ORDER BY local_approved_at ASC, source_id ASC
                       LIMIT 50""",
                    (self.gateway_id,),
                )
                pending = cursor.fetchall()
        except Exception as err:
            err_code = err.args[0] if getattr(err, "args", None) else None
            if err_code in (1054, 1146):
                # Migration 015 not applied yet; skip cleanly without interrupting live sync.
                return 0
            logger.warning("Failed to read pending local devices: %s", type(err).__name__)
            return 0

        if not pending:
            return 0

        payload_devices = []
        for row in pending:
            caps = self._parse_json_obj(row.get("capabilities"))
            cap_val = row.get("capacity_kg")
            try:
                cap_num = float(cap_val) if cap_val is not None else None
            except (TypeError, ValueError):
                cap_num = None
            payload_devices.append({
                "source_id": row["source_id"],
                "device_type": row["device_type"],
                "source_kind": row.get("source_kind") or "physical",
                "label": row.get("label") or row["source_id"],
                "capacity_kg": cap_num,
                "capabilities": caps,
            })

        try:
            res = self.session.post(
                f"{CLOUD_BASE_URL}/edge/devices/sync",
                json={"devices": payload_devices},
                headers={"Authorization": f"Bearer {self.credential}"},
                timeout=API_TIMEOUT_SECONDS,
            )
            if res.status_code != 200:
                logger.warning(
                    "Local device sync returned HTTP %s; retaining pending_sync devices.",
                    res.status_code,
                )
                self._handle_http_forbidden(res.status_code)
                return 0
            body = res.json()
            synced_rows = body.get("devices")
            if not isinstance(synced_rows, list):
                logger.warning("Malformed /edge/devices/sync response; retaining pending_sync devices.")
                return 0
            new_rev = body.get("config_revision")
            write_conn = self.get_db_connection()
            with write_conn.cursor() as cursor:
                for item in synced_rows:
                    if not isinstance(item, dict) or not item.get("source_id") or not item.get("cloud_device_id"):
                        continue
                    cursor.execute(
                        """UPDATE device_registry
                           SET cloud_device_id=%s,
                               device_type=%s,
                               source_kind=%s,
                               label=%s,
                               status=%s,
                               capacity_kg=%s,
                               capabilities=%s,
                               cloud_sync_state='synced',
                               config_revision=%s,
                               updated_at=CURRENT_TIMESTAMP
                           WHERE gateway_id=%s AND source_id=%s""",
                        (
                            item["cloud_device_id"],
                            item.get("device_type") or "washer",
                            item.get("source_kind") or "physical",
                            item.get("label") or item["source_id"],
                            item.get("status") or "active",
                            item.get("capacity_kg"),
                            json.dumps(item.get("capabilities") or {}),
                            int(new_rev) if isinstance(new_rev, int) else self.config_revision,
                            self.gateway_id,
                            item["source_id"],
                        ),
                    )
                if isinstance(new_rev, int) and new_rev > self.config_revision:
                    cursor.execute(
                        """UPDATE gateway_configuration
                           SET config_revision=%s, updated_at=CURRENT_TIMESTAMP
                           WHERE gateway_id=%s""",
                        (new_rev, self.gateway_id),
                    )
            write_conn.commit()
            if isinstance(new_rev, int) and new_rev > self.config_revision:
                self.config_revision = new_rev
            if synced_rows:
                logger.info("Synced %d locally commissioned device(s) to cloud (rev=%d).", len(synced_rows), self.config_revision)
            return len(synced_rows)
        except Exception as err:
            if self.connection and self.connection.open:
                self.connection.rollback()
            logger.warning("Local device sync failed: %s", type(err).__name__)
            return 0

    def sync_device_config(self):
        """Fetches approved device list from cloud GET /edge/config and updates local registry."""
        if self.status != "active" or not self.credential:
            return

        try:
            url = f"{CLOUD_BASE_URL}/edge/config"
            res = self.session.get(
                url,
                headers={"Authorization": f"Bearer {self.credential}"},
                timeout=API_TIMEOUT_SECONDS,
            )
            if res.status_code == 200:
                data = res.json()
                devices = data.get("devices")
                if (not isinstance(devices, list) or data.get("gateway_id") != self.gateway_id
                        or data.get("branch_id") != self.branch_id):
                    raise ValueError("Cloud device configuration has invalid identity or device list")
                new_rev = int(data.get("config_revision", 1))
                conn = self.get_db_connection()
                with conn.cursor() as cursor:
                    cursor.execute(
                        """UPDATE device_registry
                           SET status='retired'
                           WHERE status IN ('active', 'maintenance')
                             AND gateway_id=%s
                             AND cloud_sync_state='synced'""",
                        (self.gateway_id,),
                    )
                    for d in devices:
                        cursor.execute(
                            """INSERT INTO device_registry
                               (source_id, gateway_id, cloud_device_id, device_type, source_kind, label,
                                status, capacity_kg, capabilities, config_revision, cloud_sync_state)
                               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'synced')
                               ON DUPLICATE KEY UPDATE
                                   gateway_id = VALUES(gateway_id),
                                   cloud_device_id = VALUES(cloud_device_id),
                                   device_type = VALUES(device_type),
                                   source_kind = VALUES(source_kind),
                                   label = VALUES(label),
                                   status = VALUES(status),
                                   capacity_kg = VALUES(capacity_kg),
                                   capabilities = VALUES(capabilities),
                                   config_revision = VALUES(config_revision),
                                   cloud_sync_state = 'synced',
                                   updated_at = CURRENT_TIMESTAMP""",
                            (
                                d["source_id"],
                                self.gateway_id,
                                d["id"],
                                d["device_type"],
                                d.get("source_kind", "physical"),
                                d["label"],
                                d["status"],
                                d.get("capacity_kg"),
                                json.dumps(d.get("capabilities", {})),
                                new_rev,
                            ),
                        )
                    cursor.execute(
                        """UPDATE gateway_configuration
                           SET config_revision=%s, updated_at=CURRENT_TIMESTAMP
                           WHERE gateway_id=%s""",
                        (new_rev, self.gateway_id),
                    )
                conn.commit()
                self.config_revision = new_rev
                logger.info("Synchronized %d approved device(s) from cloud config (rev=%d).", len(devices), self.config_revision)
        except Exception as e:
            if self.connection and self.connection.open:
                self.connection.rollback()
            logger.warning("Failed to synchronize device config from cloud: %s", e)

    def sync_discoveries(self):
        """Syncs pending discovered candidates to cloud POST /edge/discoveries."""
        if self.status != "active" or not self.credential:
            return

        read_conn = self.get_state_db_connection()
        with read_conn.cursor() as cursor:
            cursor.execute(
                """SELECT candidate_id, source_id, proposed_type, evidence_quality,
                          first_seen_at, last_seen_at
                   FROM device_discoveries
                   WHERE gateway_id=%s AND is_synced = 0
                     AND rejection_reason IS NULL AND decision = 'pending'
                   LIMIT 20"""
                , (self.gateway_id,)
            )
            candidates = cursor.fetchall()

        if not candidates:
            return

        payload_list = []
        for c in candidates:
            quality = {}
            if c.get("evidence_quality"):
                try:
                    quality = json.loads(c["evidence_quality"])
                except Exception:
                    pass

            payload_list.append({
                "candidate_id": c["candidate_id"],
                "source_id": c["source_id"],
                "proposed_type": c.get("proposed_type"),
                "evidence_quality": quality,
                "first_seen_at": c["first_seen_at"].isoformat() if hasattr(c["first_seen_at"], "isoformat") else str(c["first_seen_at"]),
                "last_seen_at": c["last_seen_at"].isoformat() if hasattr(c["last_seen_at"], "isoformat") else str(c["last_seen_at"]),
            })

        try:
            url = f"{CLOUD_BASE_URL}/edge/discoveries"
            res = self.session.post(
                url,
                json={"candidates": payload_list},
                headers={"Authorization": f"Bearer {self.credential}"},
                timeout=API_TIMEOUT_SECONDS,
            )
            if res.status_code == 200:
                submitted = {str(c["candidate_id"]) for c in candidates}
                body = res.json()
                accepted = body.get("accepted_ids")
                rejected = body.get("rejected", [])
                if (not isinstance(accepted, list) or not isinstance(rejected, list)
                        or any(str(item) not in submitted for item in accepted)
                        or any(not isinstance(item, dict) or str(item.get("candidate_id")) not in submitted
                               or not isinstance(item.get("reason"), str) for item in rejected)
                        or {str(item) for item in accepted}.intersection(
                            str(item["candidate_id"]) for item in rejected)):
                    logger.warning("Invalid discovery acknowledgement; retaining pending candidates")
                    return
                write_conn = self.get_db_connection()
                with write_conn.cursor() as cursor:
                    if accepted:
                        placeholders = ", ".join(["%s"] * len(accepted))
                        cursor.execute(f"UPDATE device_discoveries SET is_synced = 1 WHERE candidate_id IN ({placeholders})", accepted)
                    for item in rejected:
                        if item.get("retryable") is False:
                            cursor.execute(
                                "UPDATE device_discoveries SET rejection_reason=%s WHERE candidate_id=%s",
                                (item["reason"][:255], item["candidate_id"]),
                            )
                write_conn.commit()
                logger.info("Cloud acknowledged %d discovery candidate(s).", len(accepted))
            else:
                self._handle_http_forbidden(res.status_code)
        except Exception as e:
            logger.warning("Failed to sync discoveries to cloud: %s", e)

    def fetch_pending_telemetry(self, limit: int = BATCH_SIZE) -> List[Dict[str, Any]]:
        conn = self.get_state_db_connection()
        with conn.cursor() as cursor:
            sql = """
                SELECT t.id, t.record_id, t.source_id, t.boot_id, t.sequence, t.gateway_receipt_at,
                       t.recorded_at, t.data_payload, t.device_id, t.source_kind, t.source_time_quality,
                       t.quality_metadata
                FROM sensor_telemetry t
                JOIN device_registry d
                  ON d.gateway_id = t.gateway_id AND d.source_id = t.source_id
                WHERE t.is_synced = 0 AND t.quarantine_reason IS NULL
                  AND t.gateway_id = %s
                  AND d.status IN ('active', 'maintenance')
                  AND d.cloud_sync_state = 'synced'
                ORDER BY t.id ASC
                LIMIT %s;
            """
            cursor.execute(sql, (self.gateway_id, limit))
            return cursor.fetchall()

    def update_sync_status(self, accepted_ids: List[int], rejected_records: List[Dict[str, Any]]):
        """Strictly acknowledges ONLY committed IDs with cloud_acknowledged_at timestamp."""
        conn = self.get_db_connection()
        with conn.cursor() as cursor:
            if accepted_ids:
                placeholders = ", ".join(["%s"] * len(accepted_ids))
                cursor.execute(
                    f"""UPDATE sensor_telemetry
                        SET is_synced = 1, cloud_acknowledged_at = CURRENT_TIMESTAMP
                        WHERE id IN ({placeholders});""",
                    accepted_ids,
                )

            for rej in rejected_records:
                edge_id = rej.get("edge_id")
                reason = rej.get("reason", "Rejected by cloud")
                if edge_id:
                    cursor.execute(
                        """UPDATE sensor_telemetry
                           SET is_synced = -1, quarantine_reason = %s
                           WHERE id = %s;""",
                        (str(reason)[:255], edge_id),
                    )
        conn.commit()

    def run_sync_cycle(self) -> int:
        if not DB_PASSWORD or not CLOUD_BASE_URL.startswith("https://"):
            raise RuntimeError("Database password and HTTPS cloud endpoint are required")
        self.refresh_gateway_state()

        if self.status != "active":
            if self.status == "awaiting_confirmation":
                self.refresh_cloud_gateway_status()
            return 0

        # Sync discoveries
        self.sync_discoveries()

        # Sync telemetry
        records = self.fetch_pending_telemetry(limit=BATCH_SIZE)
        if not records:
            now_mono = time.monotonic()
            heartbeat_due = (
                self.last_empty_sync_heartbeat_at is None
                or (now_mono - self.last_empty_sync_heartbeat_at) >= EMPTY_SYNC_HEARTBEAT_SECONDS
            )
            if heartbeat_due:
                try:
                    response = self.session.post(
                        f"{CLOUD_BASE_URL}/edge/sync",
                        json={"schema_version": 1, "gateway_id": self.gateway_id,
                              "batch_id": str(uuid.uuid4()), "heartbeat": True, "records": []},
                        headers={"Authorization": f"Bearer {self.credential}"},
                        timeout=API_TIMEOUT_SECONDS,
                    )
                    response.raise_for_status()
                    self.last_empty_sync_heartbeat_at = now_mono
                    revision = response.json().get("config_revision", self.config_revision)
                    if isinstance(revision, int) and revision > self.config_revision:
                        self.sync_device_config()
                except requests.exceptions.RequestException as error:
                    logger.warning("Heartbeat failed: %s", error)
                    if getattr(error.response, "status_code", None) == 403:
                        self.refresh_cloud_gateway_status()
            self.backoff_delay = self._next_idle_delay()
            return 0

        # Coalesce routine normal-gas telemetry rows into small batches before syncing.
        now_mono = time.monotonic()
        if (
            TELEMETRY_FLUSH_INTERVAL_SECONDS > 0
            and len(records) < BATCH_SIZE
            and self.last_telemetry_flush_at is not None
            and (now_mono - self.last_telemetry_flush_at) < TELEMETRY_FLUSH_INTERVAL_SECONDS
        ):
            has_urgent = any(
                str((self._parse_json_obj(r.get("quality_metadata"))).get("gas_condition") or "")
                in lpg_interpreter.GAS_BURST_CONDITIONS
                or bool((self._parse_json_obj(r.get("quality_metadata"))).get("maintenance_mode"))
                for r in records
            )
            if not has_urgent:
                self.backoff_delay = self._next_idle_delay()
                return 0

        logger.info("Preparing sync batch for %d record(s)...", len(records))

        batch_records = []
        batch_ids = []

        for row in records:
            payload_data = row["data_payload"]
            if isinstance(payload_data, str):
                try:
                    payload_data = json.loads(payload_data)
                except json.JSONDecodeError:
                    self.update_sync_status(accepted_ids=[], rejected_records=[{"edge_id": row["id"], "reason": "Corrupt JSON"}])
                    continue

            record_uuid = row.get("record_id")
            if not record_uuid:
                self.update_sync_status(accepted_ids=[], rejected_records=[{"edge_id": row["id"], "reason": "Missing stable record ID"}])
                continue
            batch_ids.append(row["id"])
            batch_records.append({
                "record_id": record_uuid,
                "edge_id": row["id"],
                "source_id": row["source_id"] or row.get("device_id") or "unknown_node",
                "boot_id": row.get("boot_id"),
                "sequence": row.get("sequence"),
                "gateway_receipt_at": row["gateway_receipt_at"].isoformat() if row.get("gateway_receipt_at") and hasattr(row["gateway_receipt_at"], "isoformat") else str(row.get("gateway_receipt_at") or row["recorded_at"]),
                "source_recorded_at": (row["recorded_at"].isoformat() if hasattr(row["recorded_at"], "isoformat")
                                       else str(row["recorded_at"])) if row.get("source_time_quality") in {"device_reported", "assumed_utc"} else None,
                "payload": payload_data,
                "source_kind": row.get("source_kind") or "physical",
                "quality": {**(json.loads(row["quality_metadata"]) if row.get("quality_metadata") else {}),
                            "source_time_quality": row.get("source_time_quality") or "unknown"},
            })

        if not batch_records:
            return 0

        url = f"{CLOUD_BASE_URL}/edge/sync"
        batch_payload = {
            "schema_version": 1,
            "gateway_id": self.gateway_id,
            "batch_id": str(uuid.uuid4()),
            "records": batch_records,
        }

        try:
            response = self.session.post(
                url,
                json=batch_payload,
                headers={"Authorization": f"Bearer {self.credential}"},
                timeout=API_TIMEOUT_SECONDS,
            )

            if response.status_code == 200:
                body = response.json()
                # Strict: ONLY IDs present in accepted_ids are marked synced
                accepted_ids = body.get("accepted_ids")
                rejected = body.get("rejected", [])
                if not isinstance(accepted_ids, list) or not isinstance(rejected, list):
                    logger.warning("Malformed cloud acknowledgement; retaining batch")
                    return 0
                submitted = set(batch_ids)
                if any(not isinstance(item, int) or item not in submitted for item in accepted_ids):
                    logger.warning("Cloud acknowledged an unknown edge ID; retaining batch")
                    return 0
                if any(not isinstance(item, dict) or item.get("edge_id") not in submitted for item in rejected):
                    logger.warning("Cloud rejected an unknown edge ID; retaining batch")
                    return 0

                self.update_sync_status(accepted_ids=accepted_ids, rejected_records=rejected)
                logger.info(
                    "Cloud acknowledged %d/%d records (rejected=%d).",
                    len(accepted_ids),
                    len(batch_ids),
                    len(rejected),
                )

                self.last_empty_sync_heartbeat_at = time.monotonic()
                self.last_telemetry_flush_at = self.last_empty_sync_heartbeat_at
                new_rev = body.get("config_revision", self.config_revision)
                if new_rev > self.config_revision:
                    self.sync_device_config()

                if len(accepted_ids) >= BATCH_SIZE:
                    self._mark_active_poll_burst()
                else:
                    self.backoff_delay = self._next_idle_delay()
                return len(accepted_ids)

            elif response.status_code == 403:
                logger.warning("Gateway rejected by cloud (status=%d). Refreshing state.", response.status_code)
                self.refresh_cloud_gateway_status()
                self.backoff_delay = min(self.backoff_delay * 2, MAX_BACKOFF_SECONDS)
                return 0

            else:
                logger.warning("Cloud error (HTTP %d). Retrying batch.", response.status_code)
                self.backoff_delay = min(self.backoff_delay * 2, MAX_BACKOFF_SECONDS)
                return 0

        except requests.exceptions.RequestException as err:
            logger.warning("Network failure connecting to cloud (%s). Backing off.", err)
            self.backoff_delay = min(self.backoff_delay * 1.5, MAX_BACKOFF_SECONDS)
            return 0

    def sync_machine_cycles(self) -> int:
        """Upload durable simulator outcomes; only explicit committed IDs are acknowledged."""
        conn = self.get_db_connection()
        with conn.cursor() as cursor:
            cursor.execute("""SELECT m.cycle_id,m.source_id,m.program_id,m.price_myr,m.target_seconds,
                m.running_seconds,m.outcome,m.started_at,m.finished_at
                FROM machine_cycles m
                JOIN device_registry d
                  ON d.gateway_id=m.gateway_id AND d.source_id=m.source_id
                WHERE m.gateway_id=%s AND m.cloud_acknowledged_at IS NULL
                AND m.cloud_rejection_reason IS NULL
                AND m.cloud_eligible = 1
                AND d.status IN ('active', 'maintenance')
                AND d.cloud_sync_state = 'synced'
                ORDER BY m.finished_at,m.cycle_id LIMIT 50""", (self.gateway_id,))
            rows = cursor.fetchall()
            if not rows:
                conn.rollback()
                return 0
            ids = [row["cycle_id"] for row in rows]
            placeholders = ",".join(["%s"] * len(ids))
            cursor.execute(f"""SELECT cycle_id,local_date,running_seconds
                FROM machine_cycle_daily_runtime WHERE gateway_id=%s
                AND cycle_id IN ({placeholders}) ORDER BY local_date""",
                (self.gateway_id, *ids))
            allocations = cursor.fetchall()
        conn.rollback()  # Release the read snapshot before the HTTPS request.
        by_cycle = {}
        for allocation in allocations:
            by_cycle.setdefault(allocation["cycle_id"], []).append({
                "local_date": str(allocation["local_date"]),
                "running_seconds": allocation["running_seconds"]})
        payload = []
        for row in rows:
            daily = by_cycle.get(row["cycle_id"])
            if daily is None:
                # Older outcomes predate daily allocation; allocate to Malaysia end date.
                from zoneinfo import ZoneInfo
                day = row["finished_at"].replace(tzinfo=timezone.utc).astimezone(
                    ZoneInfo("Asia/Kuala_Lumpur")).date()
                daily = [{"local_date": str(day), "running_seconds": row["running_seconds"]}]
            payload.append({"cycle_id": row["cycle_id"], "source_id": row["source_id"],
                "program_id": row["program_id"], "price_myr": str(row["price_myr"]),
                "target_seconds": row["target_seconds"], "running_seconds": row["running_seconds"],
                "outcome": row["outcome"],
                "started_at": row["started_at"].replace(tzinfo=timezone.utc).isoformat(),
                "finished_at": row["finished_at"].replace(tzinfo=timezone.utc).isoformat(),
                "daily_runtime": daily})
        try:
            response = self.session.post(f"{CLOUD_BASE_URL}/edge/machine-cycles/batch",
                json={"cycles": payload},
                headers={"Authorization": f"Bearer {self.credential}"},
                timeout=min(45, max(API_TIMEOUT_SECONDS, len(rows) * 2)))
            response.raise_for_status()
            result = response.json()
            if not isinstance(result, dict):
                logger.warning("Malformed machine cycle response; retaining batch")
                return 0
            accepted = result.get("accepted_cycle_ids")
            submitted = set(ids)
            if (not isinstance(accepted, list) or
                    any(not isinstance(item, str) or item not in submitted for item in accepted)):
                logger.warning("Malformed machine cycle acknowledgement; retaining batch")
                return 0
            if accepted:
                with conn.cursor() as cursor:
                    marks = ",".join(["%s"] * len(accepted))
                    cursor.execute(f"""UPDATE machine_cycles SET cloud_acknowledged_at=UTC_TIMESTAMP(6)
                        WHERE gateway_id=%s AND cycle_id IN ({marks})
                        AND cloud_acknowledged_at IS NULL""", (self.gateway_id, *accepted))
                conn.commit()
            rejected = result.get("rejected", [])
            if isinstance(rejected, list):
                quarantined = False
                with conn.cursor() as cursor:
                    for item in rejected:
                        if (isinstance(item, dict) and item.get("cycle_id") in submitted
                                and item.get("reason") == "Conflicting cycle ID"):
                            cursor.execute("""UPDATE machine_cycles SET cloud_rejection_reason=%s
                                WHERE gateway_id=%s AND cycle_id=%s AND cloud_acknowledged_at IS NULL""",
                                (item["reason"], self.gateway_id, item["cycle_id"]))
                            quarantined = True
                        if isinstance(item, dict):
                            logger.warning("Machine cycle rejected by cloud: %s", item.get("reason", "unknown"))
                if quarantined:
                    conn.commit()
            return len(accepted)
        except (requests.exceptions.RequestException, ValueError) as error:
            logger.warning("Machine cycle sync failed: %s", type(error).__name__)
            self._handle_http_forbidden(getattr(getattr(error, "response", None), "status_code", None))
            return 0

    def sync_incidents(self) -> int:
        """Upload ordered edge incident transitions and mark only cloud-accepted IDs."""
        if self.status != "active" or not self.gateway_id or not self.credential:
            return 0
        try:
            conn = self.get_db_connection()
            with conn.cursor() as cursor:
                cursor.execute(
                    """SELECT o.transition_id, o.source_id, o.episode_id, o.domain, o.condition_key,
                              o.transition_type, o.severity, o.fault_code, o.fault_name, o.summary,
                              o.rule_version, o.revision, o.evidence_json, o.occurred_at
                       FROM edge_incident_outbox o
                       JOIN device_registry d
                         ON d.gateway_id=o.gateway_id AND d.source_id=o.source_id
                       WHERE o.gateway_id=%s AND o.is_synced=0
                         AND d.status IN ('active', 'maintenance')
                         AND d.cloud_sync_state='synced'
                       ORDER BY o.id ASC
                       LIMIT 25""",
                    (self.gateway_id,),
                )
                rows = cursor.fetchall()
            conn.commit()
        except Exception as err:
            err_code = err.args[0] if getattr(err, "args", None) else None
            if err_code == 1146:
                return 0
            logger.warning("Edge incident outbox read failed: %s", type(err).__name__)
            return 0

        if not rows:
            return 0

        transitions = []
        submitted_ids = set()
        for row in rows:
            tid = str(row["transition_id"])
            submitted_ids.add(tid)
            raw_ev = row.get("evidence_json")
            if isinstance(raw_ev, str):
                try:
                    raw_ev = json.loads(raw_ev)
                except ValueError:
                    raw_ev = {}
            occ = row["occurred_at"]
            occ_iso = occ.isoformat() if hasattr(occ, "isoformat") else str(occ)
            transitions.append(
                {
                    "transition_id": tid,
                    "source_id": row["source_id"],
                    "episode_id": str(row["episode_id"]),
                    "domain": row["domain"],
                    "condition_key": row["condition_key"],
                    "transition_type": row["transition_type"],
                    "severity": row["severity"],
                    "fault_code": row.get("fault_code"),
                    "fault_name": row.get("fault_name"),
                    "summary": row["summary"],
                    "rule_version": row["rule_version"],
                    "revision": int(row["revision"]),
                    "evidence": raw_ev if isinstance(raw_ev, dict) else {},
                    "occurred_at": occ_iso,
                }
            )

        try:
            resp = self.session.post(
                f"{CLOUD_BASE_URL}/edge/incidents",
                json={"gateway_id": self.gateway_id, "transitions": transitions},
                headers={"Authorization": f"Bearer {self.credential}"},
                timeout=API_TIMEOUT_SECONDS,
            )
            if resp.status_code != 200:
                logger.warning("Edge incident sync returned HTTP %d", resp.status_code)
                self._handle_http_forbidden(resp.status_code)
                return 0
            body = resp.json()
            accepted = body.get("accepted_ids", [])
            rejected = body.get("rejected", [])
            if not isinstance(accepted, list) or any(t not in submitted_ids for t in accepted):
                logger.warning("Cloud incident acknowledgement included invalid transition ID")
                return 0
            conn = self.get_db_connection()
            with conn.cursor() as cursor:
                if accepted:
                    placeholders = ", ".join(["%s"] * len(accepted))
                    cursor.execute(
                        f"""UPDATE edge_incident_outbox
                            SET is_synced=1, sync_error=NULL, synced_at=UTC_TIMESTAMP(6)
                            WHERE gateway_id=%s AND transition_id IN ({placeholders})""",
                        (self.gateway_id, *accepted),
                    )
                if isinstance(rejected, list):
                    for rej in rejected:
                        if not isinstance(rej, dict):
                            continue
                        rtid = rej.get("transition_id")
                        if rtid in submitted_ids and not rej.get("retryable", True):
                            cursor.execute(
                                """UPDATE edge_incident_outbox
                                   SET is_synced=-1, sync_error=%s
                                   WHERE gateway_id=%s AND transition_id=%s""",
                                (str(rej.get("reason") or "rejected")[:255], self.gateway_id, rtid),
                            )
            conn.commit()
            return len(accepted)
        except (requests.exceptions.RequestException, ValueError) as error:
            logger.warning("Edge incident sync failed: %s", type(error).__name__)
            return 0

    def close(self):
        if self.connection and self.connection.open:
            self.connection.close()
        if self.state_connection and self.state_connection.open:
            self.state_connection.close()
        self.session.close()


def run_worker_iteration(worker: EdgeSyncWorker) -> None:
    worker.refresh_gateway_state()
    if worker.status == "awaiting_confirmation":
        worker.refresh_cloud_gateway_status()
    if worker.status == "active":
        worker.sync_local_devices()
    used_combined_poll = worker.poll_combined_commands() if worker.status == "active" else False
    worker.sync_machine_operations(poll_commands=not used_combined_poll)
    worker.sync_lpg_operations(poll_commands=not used_combined_poll)
    worker.sync_lpg_presence()
    worker.run_sync_cycle()
    if worker.status == "active":
        worker.sync_machine_cycles()
        worker.sync_incidents()


def main():
    logger.info("Starting SpinSense Edge-to-Cloud Sync Worker on Raspberry Pi 5...")
    worker = EdgeSyncWorker()

    try:
        while RUNNING:
            try:
                run_worker_iteration(worker)
            except Exception as e:
                logger.error("Error in sync worker cycle: %s", e, exc_info=True)
            time.sleep(worker.backoff_delay)
    finally:
        worker.close()
        logger.info("Sync worker stopped cleanly.")


if __name__ == "__main__":
    main()
