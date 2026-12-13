"""
SpinSense Pi 5 Gateway Identity & Local Credential Manager
Securely provisions, stores, and loads local gateway UUID and bearer secret.
"""

import json
import logging
import os
import secrets
import stat
import uuid
from typing import Any, Dict, Optional, Tuple

logger = logging.getLogger("spinsense.config")

DEFAULT_CREDENTIAL_PATH = os.getenv(
    "SPINSENSE_CREDENTIALS_FILE",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), ".spinsense_gateway.json"),
)


def get_or_create_gateway_credentials(filepath: str = DEFAULT_CREDENTIAL_PATH) -> Tuple[str, str]:
    """
    Returns (gateway_id, bearer_credential).
    If file exists, securely reads it.
    If not, generates a new UUID and 256-bit random secret, writing with 0600 permissions.
    """
    if os.path.lexists(filepath):
        stored = get_stored_gateway_credentials(filepath)
        if stored is None:
            raise RuntimeError("Gateway credential file is invalid; preserve it for recovery")
        return stored

    gw_id = str(uuid.uuid4())
    cred = secrets.token_hex(32)  # 256-bit bearer secret
    os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
    try:
        fd = os.open(filepath, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        stored = get_stored_gateway_credentials(filepath)
        if stored is None:
            raise RuntimeError("Gateway credential file is invalid; preserve it for recovery")
        return stored
    with os.fdopen(fd, "w", encoding="utf-8") as file:
        json.dump({"gateway_id": gw_id, "credential": cred}, file)
        file.flush()
        os.fsync(file.fileno())
    os.chmod(filepath, stat.S_IRUSR | stat.S_IWUSR)

    logger.info("Generated new gateway identity %s at %s", gw_id, filepath)
    return gw_id, cred


def get_stored_gateway_credentials(filepath: str = DEFAULT_CREDENTIAL_PATH) -> Optional[Tuple[str, str]]:
    """Returns (gateway_id, bearer_credential) if credentials file exists, else None."""
    if not os.path.lexists(filepath):
        return None
    try:
        details = os.lstat(filepath)
        if not stat.S_ISREG(details.st_mode):
            raise ValueError("Gateway credential path is not a regular file")
        if os.name != "nt" and details.st_mode & (stat.S_IRWXG | stat.S_IRWXO):
            raise ValueError("Gateway credential file permissions are too broad")
        with open(filepath, "r", encoding="utf-8") as f:
            data = json.load(f)
        gw_id = str(uuid.UUID(data["gateway_id"]))
        credential = data["credential"]
        if not isinstance(credential, str) or len(credential) != 64:
            raise ValueError("Invalid gateway credential")
        bytes.fromhex(credential)
        return gw_id, credential
    except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as error:
        raise RuntimeError("Gateway credential file is invalid; preserve it for recovery") from error


def load_gateway_db_state(conn, gateway_id: Optional[str] = None) -> Dict[str, Any]:
    """Queries local state only for the credential file's gateway identity."""
    row = None
    with conn.cursor() as cursor:
        if gateway_id:
            cursor.execute(
                """SELECT gateway_id, organization_id, branch_id, status, config_revision,
                          created_at, updated_at
                   FROM gateway_configuration WHERE gateway_id=%s""",
                (gateway_id,),
            )
            row = cursor.fetchone()
    return row or {
        "gateway_id": None,
        "organization_id": None,
        "branch_id": None,
        "status": "unpaired",
        "config_revision": 1,
    }


def save_gateway_db_state(
    conn,
    gateway_id: str,
    organization_id: Optional[str],
    branch_id: Optional[str],
    status: str,
    config_revision: int = 1,
):
    """Upserts gateway configuration in local MariaDB."""
    with conn.cursor() as cursor:
        cursor.execute(
            """INSERT INTO gateway_configuration
               (gateway_id, organization_id, branch_id, status, config_revision)
               VALUES (%s, %s, %s, %s, %s)
               ON DUPLICATE KEY UPDATE
                   organization_id = VALUES(organization_id),
                   branch_id = VALUES(branch_id),
                   status = VALUES(status),
                   config_revision = VALUES(config_revision),
                   updated_at = CURRENT_TIMESTAMP""",
            (gateway_id, organization_id, branch_id, status, config_revision),
        )
    conn.commit()


def ensure_local_gateway_binding(conn, filepath: str = DEFAULT_CREDENTIAL_PATH) -> Dict[str, Any]:
    """Ensure a persistent local gateway_id exists in credentials and MariaDB before cloud pairing.

    Uses INSERT IGNORE so an already-active or awaiting_confirmation binding is never overwritten.
    """
    gw_id, _cred = get_or_create_gateway_credentials(filepath)
    state = load_gateway_db_state(conn, gw_id)
    if state.get("gateway_id") == gw_id:
        return state
    with conn.cursor() as cursor:
        cursor.execute(
            """INSERT IGNORE INTO gateway_configuration
               (gateway_id, organization_id, branch_id, status, config_revision)
               VALUES (%s, NULL, NULL, 'unpaired', 1)""",
            (gw_id,),
        )
    conn.commit()
    return load_gateway_db_state(conn, gw_id)


def _stage_gateway_credentials(
    filepath: str, gw_id: str, credential: str
) -> str:
    """Write fresh gateway credentials to a mode-0600 sibling temp file with fsync."""
    abs_path = os.path.abspath(filepath)
    parent_dir = os.path.dirname(abs_path)
    os.makedirs(parent_dir, exist_ok=True)
    tmp_path = os.path.join(
        parent_dir,
        f".{os.path.basename(abs_path)}.tmp.{os.getpid()}.{secrets.token_hex(4)}",
    )
    fd = os.open(tmp_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            json.dump({"gateway_id": gw_id, "credential": credential}, file)
            file.flush()
            os.fsync(file.fileno())
        if os.name != "nt":
            os.chmod(tmp_path, stat.S_IRUSR | stat.S_IWUSR)
        return tmp_path
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def _exec_optional_table(cursor, sql: str, params: tuple) -> None:
    """Execute cleanup/migration SQL while tolerating absent additive tables/columns (MySQL 1054/1146)."""
    try:
        cursor.execute(sql, params)
    except Exception as err:
        err_code = err.args[0] if getattr(err, "args", None) else None
        if err_code in (1054, 1146):
            return
        raise


def reset_local_gateway_identity(
    conn,
    *,
    keep_devices: bool = True,
    filepath: str = DEFAULT_CREDENTIAL_PATH,
) -> Dict[str, Any]:
    """Rotate local gateway_id/credential safely across concurrent Pi 5 workers.

    Commits MariaDB state for new_gw_id BEFORE atomically replacing .spinsense_gateway.json
    so no concurrent worker (ingestion, sync, dispatcher, terminal bridge) can observe
    new_gw_id before its gateway_configuration and device_registry rows exist.
    Old unsynced telemetry, cycles, and incident transitions are quarantined local-only
    so prior branch data can never leak into a newly paired branch.
    """
    old_creds = get_stored_gateway_credentials(filepath)
    old_gw_id = old_creds[0] if old_creds else None

    new_gw_id = str(uuid.uuid4())
    new_cred = secrets.token_hex(32)
    tmp_path = _stage_gateway_credentials(filepath, new_gw_id, new_cred)

    try:
        with conn.cursor() as cursor:
            if old_gw_id:
                _exec_optional_table(
                    cursor,
                    """UPDATE sensor_telemetry
                       SET is_synced=-2,
                           quarantine_reason=COALESCE(quarantine_reason, 'gateway_reset')
                       WHERE gateway_id=%s AND is_synced=0""",
                    (old_gw_id,),
                )
                _exec_optional_table(
                    cursor,
                    """UPDATE machine_cycles
                       SET cloud_eligible=0
                       WHERE gateway_id=%s AND cloud_acknowledged_at IS NULL""",
                    (old_gw_id,),
                )
                _exec_optional_table(
                    cursor,
                    """UPDATE edge_incident_outbox
                       SET is_synced=-2, sync_error='gateway_reset'
                       WHERE gateway_id=%s AND is_synced=0""",
                    (old_gw_id,),
                )
                _exec_optional_table(
                    cursor,
                    """UPDATE machine_commands
                       SET status='failed', reason='gateway_reset', result_at=UTC_TIMESTAMP(6)
                       WHERE gateway_id=%s AND status IN ('queued', 'published')""",
                    (old_gw_id,),
                )
                _exec_optional_table(
                    cursor,
                    """UPDATE lpg_maintenance_sessions
                       SET status='cancelled', completed_at=COALESCE(completed_at, UTC_TIMESTAMP(6))
                       WHERE gateway_id=%s AND status='active'""",
                    (old_gw_id,),
                )
                _exec_optional_table(
                    cursor,
                    """UPDATE demo_checkouts
                       SET expires_at=UTC_TIMESTAMP(6)
                       WHERE gateway_id=%s AND confirmed_at IS NULL AND expires_at > UTC_TIMESTAMP(6)""",
                    (old_gw_id,),
                )

            cursor.execute(
                """INSERT INTO gateway_configuration
                   (gateway_id, organization_id, branch_id, status, config_revision)
                   VALUES (%s, NULL, NULL, 'unpaired', 1)""",
                (new_gw_id,),
            )

            if old_gw_id:
                if keep_devices:
                    _exec_optional_table(
                        cursor,
                        "DELETE FROM device_registry WHERE gateway_id=%s AND status='retired'",
                        (old_gw_id,),
                    )
                    _exec_optional_table(
                        cursor,
                        """UPDATE device_registry
                           SET gateway_id=%s,
                               cloud_device_id=NULL,
                               status='active',
                               approval_origin='local_pi',
                               cloud_sync_state='pending_sync',
                               config_revision=1,
                               updated_at=CURRENT_TIMESTAMP
                           WHERE gateway_id=%s AND status IN ('active', 'maintenance')""",
                        (new_gw_id, old_gw_id),
                    )
                    _exec_optional_table(
                        cursor,
                        """DELETE FROM device_discoveries
                           WHERE gateway_id=%s
                             AND source_id NOT IN (
                                 SELECT source_id FROM device_registry WHERE gateway_id=%s
                             )""",
                        (old_gw_id, new_gw_id),
                    )
                    _exec_optional_table(
                        cursor,
                        """UPDATE device_discoveries
                           SET gateway_id=%s, is_synced=0, decision='approved'
                           WHERE gateway_id=%s""",
                        (new_gw_id, old_gw_id),
                    )
                    _exec_optional_table(
                        cursor,
                        """UPDATE lpg_node_config
                           SET gateway_id=%s,
                               gas_warn_ppm=20.0,
                               gas_crit_ppm=80.0,
                               updated_at=CURRENT_TIMESTAMP
                           WHERE gateway_id=%s""",
                        (new_gw_id, old_gw_id),
                    )
                    _exec_optional_table(
                        cursor,
                        "UPDATE machine_presence SET gateway_id=%s WHERE gateway_id=%s",
                        (new_gw_id, old_gw_id),
                    )
                    _exec_optional_table(
                        cursor,
                        "UPDATE lpg_presence SET gateway_id=%s WHERE gateway_id=%s",
                        (new_gw_id, old_gw_id),
                    )
                else:
                    for table in (
                        "device_registry",
                        "device_discoveries",
                        "lpg_node_config",
                        "machine_presence",
                        "lpg_presence",
                    ):
                        _exec_optional_table(
                            cursor,
                            f"DELETE FROM {table} WHERE gateway_id=%s",
                            (old_gw_id,),
                        )

        conn.commit()
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    os.replace(tmp_path, filepath)
    if os.name != "nt":
        os.chmod(filepath, stat.S_IRUSR | stat.S_IWUSR)

    logger.info(
        "Rotated local gateway identity %s -> %s (keep_devices=%s)",
        old_gw_id,
        new_gw_id,
        keep_devices,
    )
    return {
        "previous_gateway_id": old_gw_id,
        "gateway_id": new_gw_id,
        "credential": new_cred,
        "status": "unpaired",
        "branch_id": None,
        "organization_id": None,
        "config_revision": 1,
        "keep_devices": keep_devices,
    }

