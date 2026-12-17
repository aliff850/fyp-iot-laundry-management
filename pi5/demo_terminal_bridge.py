"""Authenticated MQTT bridge for the physical demo terminal and local checkout."""
import hashlib
import hmac
import json
import logging
import os
import threading
import time
import uuid
from datetime import datetime, timezone

import paho.mqtt.client as mqtt
import pymysql
from pymysql.cursors import DictCursor
import requests

try:
    import demo_checkout
    import gateway_config
except ImportError:
    from pi5 import demo_checkout, gateway_config

log = logging.getLogger("spinsense.demo_terminal")
SOURCE = "washer-sim-01"
TERMINAL_TOPIC_SOURCE = "washer-sim-01"
_HTTP_SESSION: requests.Session | None = None
_HTTP_LOCK = threading.Lock()
_SELECTION_LOCK = threading.Lock()


def _http_session() -> requests.Session:
    global _HTTP_SESSION
    with _HTTP_LOCK:
        if _HTTP_SESSION is None:
            _HTTP_SESSION = requests.Session()
        return _HTTP_SESSION


def _reset_http_session() -> None:
    global _HTTP_SESSION
    with _HTTP_LOCK:
        if _HTTP_SESSION is not None:
            try:
                _HTTP_SESSION.close()
            except Exception:
                pass
            _HTTP_SESSION = None


def public_checkout_base_url() -> str:
    return os.getenv("SPINSENSE_PUBLIC_CHECKOUT_BASE_URL", "").strip().rstrip("/")


def cloud_base_url() -> str:
    return os.getenv("SPINSENSE_CLOUD_BASE", "").strip().rstrip("/")


def db():
    return pymysql.connect(host=os.getenv("SPINSENSE_DB_HOST", "localhost"),
        user=os.getenv("SPINSENSE_DB_USER", "edge_user"),
        password=os.environ["SPINSENSE_DB_PASSWORD"],
        database=os.getenv("SPINSENSE_DB_NAME", "edge_iot"), cursorclass=DictCursor,
        init_command="SET time_zone = '+00:00'")


def binding(conn):
    stored = gateway_config.get_stored_gateway_credentials()
    state = gateway_config.load_gateway_db_state(conn, stored[0] if stored else None)
    if not state.get("gateway_id"):
        state = gateway_config.ensure_local_gateway_binding(conn)
    return state if state.get("gateway_id") else None


def request_token(secret, gateway_id, request_id, use_cloud: bool = True):
    digest = hmac.new(secret.encode(), f"{gateway_id}:{SOURCE}:{request_id}".encode(), hashlib.sha256).hexdigest()
    return digest[:32] if (use_cloud and public_checkout_base_url()) else digest


def checkout_url_for(token: str, use_cloud: bool = True) -> str:
    public_base = public_checkout_base_url() if use_cloud else ""
    if public_base:
        return f"{public_base}/demo/checkout/{token}"
    return f"http://10.42.0.1:5000/demo/checkout/{token}"


def _program_name(conn, gateway_id: str, program_id: str) -> str:
    with conn.cursor() as cursor:
        cursor.execute(
            "SELECT state_payload FROM machine_presence WHERE gateway_id=%s AND source_id=%s",
            (gateway_id, SOURCE),
        )
        pres = cursor.fetchone()
    if pres and pres.get("state_payload"):
        try:
            parsed = json.loads(pres["state_payload"])
            prog = (parsed.get("programs") or {}).get(program_id)
            if isinstance(prog, dict) and str(prog.get("name") or "").strip():
                return str(prog["name"]).strip()[:64]
        except (ValueError, TypeError):
            pass
    return program_id.title()


def _cloud_register_checkout(row: dict, token: str, program_name: str) -> None:
    public_base = public_checkout_base_url()
    if not public_base:
        return
    cloud_base = cloud_base_url()
    creds = gateway_config.get_stored_gateway_credentials()
    if not cloud_base or not creds or not creds[1]:
        raise ValueError("Cloud checkout unavailable")
    token_hash = demo_checkout.token_hash(token)
    payload = {
        "request_id": row["request_id"],
        "source_id": SOURCE,
        "token_hash": token_hash,
        "program_id": row["program_id"],
        "program_name": program_name,
        "price_myr": str(row["price_myr"]),
        "settings_hash": row["settings_hash"],
        "expires_at": row["expires_at"].isoformat() + "Z",
    }
    for attempt in range(2):
        try:
            response = _http_session().post(
                f"{cloud_base}/edge/demo-checkouts",
                headers={
                    "Authorization": f"Bearer {creds[1]}",
                    **({"Connection": "close"} if attempt > 0 else {}),
                },
                json=payload,
                timeout=(4, 7),
            )
            if response.status_code == 200:
                return
            log.warning(
                "Cloud checkout registration rejected (status=%s attempt=%s body=%s)",
                response.status_code,
                attempt + 1,
                (response.text or "")[:160],
            )
            if response.status_code not in (502, 503, 504) or attempt == 1:
                raise ValueError("Cloud checkout unavailable")
        except requests.exceptions.RequestException as err:
            log.warning(
                "Cloud checkout registration request error (attempt=%s): %s",
                attempt + 1,
                err,
            )
            _reset_http_session()
            if attempt == 1:
                raise ValueError("Cloud checkout unavailable") from err
        time.sleep(0.5)


def _cloud_cancel_checkout(request_id: str) -> str | None:
    public_base = public_checkout_base_url()
    if not public_base:
        return None
    cloud_base = cloud_base_url()
    creds = gateway_config.get_stored_gateway_credentials()
    if not cloud_base or not creds or not creds[1]:
        return None
    try:
        response = _http_session().post(
            f"{cloud_base}/edge/demo-checkouts/{request_id}/cancel",
            headers={"Authorization": f"Bearer {creds[1]}"},
            timeout=(3, 5),
        )
        if response.status_code == 200:
            return response.json().get("status")
        log.warning(
            "Cloud checkout cancel failed (%s): status=%s",
            request_id,
            response.status_code,
        )
    except (requests.exceptions.RequestException, ValueError) as err:
        _reset_http_session()
        log.warning("Could not cancel demo checkout in cloud (%s): %s", request_id, err)
    return None


def handle_selection(client, message, secret):
    try:
        request = json.loads(message.payload)
        request_id = str(uuid.UUID(request["request_id"]))
        conn = db()
        try:
            current = binding(conn)
            has_active_branch = bool(current and current.get("branch_id") and current.get("status", "active") == "active")
            use_cloud = bool(has_active_branch and public_checkout_base_url())
            local_select = f"local/devices/{TERMINAL_TOPIC_SOURCE}/select"
            legacy_select = f"branches/{current['branch_id']}/devices/{TERMINAL_TOPIC_SOURCE}/select" if has_active_branch else ""
            if not current or message.topic not in (local_select, legacy_select):
                return
            is_local_topic = message.topic == local_select
            response_topic = (
                f"local/devices/{TERMINAL_TOPIC_SOURCE}/checkout"
                if is_local_topic
                else f"branches/{current['branch_id']}/devices/{TERMINAL_TOPIC_SOURCE}/checkout"
            )
            action = request.get("action", "select")
            if action == "cancel":
                cloud_status = _cloud_cancel_checkout(request_id) if use_cloud else None
                if cloud_status == "confirmed":
                    result = {"request_id": request_id, "status": "confirmed"}
                    client.publish(response_topic, json.dumps(result, separators=(",", ":")), qos=1)
                    return
                state = demo_checkout.cancel_request(conn, current["gateway_id"], SOURCE, request_id)
                result = {"request_id": request_id, "status": state}
                client.publish(response_topic, json.dumps(result, separators=(",", ":")), qos=1)
                return
            if action != "select":
                raise ValueError("Unsupported terminal action")
            program_id = request["program_id"]
            token = request_token(secret, current["gateway_id"], request_id, use_cloud=use_cloud)
            try:
                demo_checkout.create(conn, current["gateway_id"], SOURCE, program_id, request_id, token)
                row = demo_checkout.read(conn, token)
                if row["expires_at"] <= datetime.now(timezone.utc).replace(tzinfo=None):
                    raise ValueError("Checkout expired; select a program again")
                if use_cloud:
                    try:
                        prog_name = _program_name(conn, current["gateway_id"], row["program_id"])
                        _cloud_register_checkout(
                            {
                                "request_id": request_id,
                                "program_id": row["program_id"],
                                "price_myr": row["price_myr"],
                                "settings_hash": row["settings_hash"],
                                "expires_at": row["expires_at"],
                            },
                            token,
                            prog_name,
                        )
                    except Exception as cloud_err:
                        demo_checkout.cancel_request(conn, current["gateway_id"], SOURCE, request_id)
                        if isinstance(cloud_err, ValueError):
                            raise
                        raise ValueError("Cloud checkout unavailable") from cloud_err
                result = {"request_id": request_id, "status": "ready",
                          "program_id": row["program_id"], "price_myr": str(row["price_myr"]),
                          "checkout_url": checkout_url_for(token, use_cloud=use_cloud),
                          "expires_at": row["expires_at"].isoformat() + "Z"}
            except ValueError as error:
                conn.rollback()
                result = {"request_id": request_id, "status": "rejected", "reason": str(error)}
                if str(error) == "A checkout is already active for this machine":
                    with conn.cursor() as cursor:
                        cursor.execute("""SELECT request_id,program_id,price_myr,settings_hash,expires_at
                            FROM demo_checkouts WHERE gateway_id=%s AND source_id=%s
                            AND confirmed_at IS NULL AND expires_at>UTC_TIMESTAMP(6)
                            ORDER BY created_at DESC LIMIT 1""", (current["gateway_id"], SOURCE))
                        existing = cursor.fetchone()
                    if existing and existing["request_id"] and existing["program_id"] == program_id:
                        old_token = request_token(secret, current["gateway_id"], existing["request_id"], use_cloud=use_cloud)
                        try:
                            if use_cloud:
                                prog_name = _program_name(conn, current["gateway_id"], existing["program_id"])
                                _cloud_register_checkout(
                                    {
                                        "request_id": existing["request_id"],
                                        "program_id": existing["program_id"],
                                        "price_myr": existing["price_myr"],
                                        "settings_hash": existing["settings_hash"],
                                        "expires_at": existing["expires_at"],
                                    },
                                    old_token,
                                    prog_name,
                                )
                            result = {"request_id": request_id, "checkout_request_id": existing["request_id"],
                                      "status": "ready", "program_id": existing["program_id"],
                                      "price_myr": str(existing["price_myr"]),
                                      "checkout_url": checkout_url_for(old_token, use_cloud=use_cloud),
                                      "expires_at": existing["expires_at"].isoformat() + "Z"}
                        except ValueError as cloud_err:
                            result = {"request_id": request_id, "status": "rejected", "reason": str(cloud_err)}
            client.publish(response_topic, json.dumps(result, separators=(",", ":")), qos=1)
        finally:
            conn.close()
    except (ValueError, KeyError, TypeError, pymysql.MySQLError):
        log.exception("Could not handle terminal selection")


def publish_status(client, current, secret):
    conn = db()
    try:
        with conn.cursor() as cursor:
            cursor.execute("""SELECT c.request_id,c.gateway_id,c.source_id,c.program_id,c.price_myr,
                c.confirmed_at,c.expires_at,m.status AS command_status,m.issued_at,m.result_at,
                c.created_at FROM demo_checkouts c
                LEFT JOIN machine_commands m ON m.command_id=c.command_id
                WHERE c.gateway_id=%s AND c.source_id=%s ORDER BY c.created_at DESC LIMIT 1""",
                (current["gateway_id"], SOURCE))
            row = cursor.fetchone()
            cursor.execute("""SELECT state_payload,last_seen_at FROM machine_presence
                WHERE gateway_id=%s AND source_id=%s""", (current["gateway_id"], SOURCE))
            presence = cursor.fetchone()
            cycle = None
            if row and row["confirmed_at"] and row["command_status"] == "succeeded" and row["issued_at"]:
                cursor.execute("""SELECT outcome FROM machine_cycles
                    WHERE gateway_id=%s AND source_id=%s AND program_id=%s
                    AND started_at BETWEEN %s - INTERVAL 2 SECOND AND %s + INTERVAL 10 SECOND
                    ORDER BY started_at DESC LIMIT 1""",
                    (row["gateway_id"], row["source_id"], row["program_id"],
                     row["issued_at"], row["result_at"] or row["issued_at"]))
                cycle = cursor.fetchone()
        values = json.loads(presence["state_payload"] or "{}") if presence else {}
        fresh = bool(presence and presence["last_seen_at"] and
                     (datetime.now(timezone.utc).replace(tzinfo=None) - presence["last_seen_at"]).total_seconds() <= 45)
        programs = values.get("programs", {})
        program_catalog = [
            {"id": program_id, "name": str(settings.get("name") or program_id.title()),
             "price_myr": str(settings["price_myr"])}
            for program_id, settings in (programs.items() if fresh and isinstance(programs, dict) else [])
            if isinstance(settings, dict) and settings.get("price_myr") is not None
        ][:6]
        has_active_branch = bool(current.get("branch_id") and current.get("status", "active") == "active")
        use_cloud = bool(has_active_branch and public_checkout_base_url())
        epoch_ms = int(time.time() * 1000)
        payload = {"request_id": row["request_id"] if row else "",
                   "program_id": row["program_id"] if row else None,
                   "price_myr": str(row["price_myr"]) if row else None,
                   "program_catalog": program_catalog,
                   "server_epoch_ms": epoch_ms,
                   "checkout_status": "none" if not row else "confirmed" if row["confirmed_at"] else
                     "expired" if row["expires_at"] <= datetime.now(timezone.utc).replace(tzinfo=None) else "awaiting_demo_payment",
                   "command_status": row["command_status"] if row else None,
                   "cycle_outcome": cycle["outcome"] if cycle else None,
                   "machine_state": values.get("state", "unknown") if fresh else "unknown",
                   "remaining_seconds": values.get("remaining_seconds") if fresh else None,
                   "sample_at": presence["last_seen_at"].isoformat() + "Z" if presence and presence["last_seen_at"] else None}
        if row and row["request_id"] and not row["confirmed_at"] and row["expires_at"] > datetime.now(timezone.utc).replace(tzinfo=None):
            token = request_token(secret, current["gateway_id"], row["request_id"], use_cloud=use_cloud)
            payload["checkout_url"] = checkout_url_for(token, use_cloud=use_cloud)
        encoded_status = json.dumps(payload, separators=(",", ":"))
        client.publish(f"local/devices/{TERMINAL_TOPIC_SOURCE}/status", encoded_status, qos=0)
        if has_active_branch:
            client.publish(f"branches/{current['branch_id']}/devices/{TERMINAL_TOPIC_SOURCE}/status", encoded_status, qos=0)
        # Provide wall-clock sync on existing ACL-permitted local/devices/{source_id}/status for any other terminals
        try:
            with conn.cursor() as cursor:
                cursor.execute(
                    """SELECT source_id FROM device_registry
                       WHERE gateway_id=%s AND source_id<>%s
                         AND status IN ('active', 'maintenance')
                         AND device_type IN ('washer', 'dryer', 'washer_dryer')
                       UNION
                       SELECT source_id FROM device_discoveries
                       WHERE gateway_id=%s AND source_id<>%s
                         AND proposed_type IN ('washer', 'dryer', 'washer_dryer')""",
                    (current["gateway_id"], TERMINAL_TOPIC_SOURCE, current["gateway_id"], TERMINAL_TOPIC_SOURCE),
                )
                other_sources = [r["source_id"] for r in cursor.fetchall() if r.get("source_id")]
            if other_sources:
                clock_payload = json.dumps({"server_epoch_ms": epoch_ms}, separators=(",", ":"))
                for other_src in other_sources:
                    client.publish(f"local/devices/{other_src}/status", clock_payload, qos=0)
        except pymysql.MySQLError:
            pass
    finally:
        conn.close()


def dispatch_selection(client, message, secret):
    def _run():
        with _SELECTION_LOCK:
            handle_selection(client, message, secret)

    threading.Thread(target=_run, daemon=True, name="terminal-select").start()


def main():
    logging.basicConfig(level=logging.INFO)
    secret = os.environ["SPINSENSE_TERMINAL_TOKEN_SECRET"]
    if len(secret) < 32:
        raise ValueError("Terminal token secret is too short")
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="spinsense-demo-terminal-bridge")
    client.username_pw_set(os.environ["SPINSENSE_TERMINAL_BRIDGE_MQTT_USERNAME"],
                           os.environ["SPINSENSE_TERMINAL_BRIDGE_MQTT_PASSWORD"])
    subscriptions = set()
    subscriptions_lock = threading.Lock()

    def on_connect(connected_client, _userdata, _flags, reason_code, _properties):
        if reason_code.is_failure:
            log.error("Terminal bridge MQTT connection refused: %s", reason_code)
            return
        # MQTT subscriptions do not survive every reconnect. Rebuild from the
        # authenticated gateway binding instead of trusting the old local set.
        with subscriptions_lock:
            subscriptions.clear()
        try:
            conn = db()
            try:
                current = binding(conn)
            finally:
                conn.close()
            if current:
                topics = [f"local/devices/{TERMINAL_TOPIC_SOURCE}/select"]
                if current.get("status") == "active" and current.get("branch_id"):
                    topics.append(f"branches/{current['branch_id']}/devices/{TERMINAL_TOPIC_SOURCE}/select")
                for topic in topics:
                    result, _mid = connected_client.subscribe(topic, qos=1)
                    if result == mqtt.MQTT_ERR_SUCCESS:
                        with subscriptions_lock:
                            subscriptions.add(topic)
        except (pymysql.MySQLError, ValueError, KeyError):
            log.exception("Terminal bridge could not restore MQTT subscription")

    def on_disconnect(_client, _userdata, _disconnect_flags, _reason_code, _properties):
        with subscriptions_lock:
            subscriptions.clear()

    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = lambda _c, _u, msg: dispatch_selection(client, msg, secret)
    client.connect(os.getenv("MQTT_BROKER", "10.42.0.1"), int(os.getenv("MQTT_PORT", "1883")), 60)
    client.loop_start()
    try:
        while True:
            try:
                conn = db()
                try:
                    current = binding(conn)
                finally:
                    conn.close()
                wanted = set()
                if current:
                    wanted.add(f"local/devices/{TERMINAL_TOPIC_SOURCE}/select")
                    if current.get("status") == "active" and current.get("branch_id"):
                        wanted.add(f"branches/{current['branch_id']}/devices/{TERMINAL_TOPIC_SOURCE}/select")
                if client.is_connected():
                    with subscriptions_lock:
                        removed = subscriptions - wanted
                        added = wanted - subscriptions
                        for topic in removed:
                            client.unsubscribe(topic)
                            subscriptions.discard(topic)
                        for topic in added:
                            result, _mid = client.subscribe(topic, qos=1)
                            if result == mqtt.MQTT_ERR_SUCCESS:
                                subscriptions.add(topic)
                if current and client.is_connected():
                    publish_status(client, current, secret)
            except (pymysql.MySQLError, ValueError, KeyError):
                log.exception("Terminal status unavailable")
            time.sleep(2)
    finally:
        client.disconnect()
        client.loop_stop()


if __name__ == "__main__":
    main()
