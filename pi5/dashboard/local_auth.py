"""Writable mode-0600 local auth store for Pi 5 dashboard staff and installer code credentials."""

import json
import os
from pathlib import Path
import secrets
import tempfile
from typing import Any

from werkzeug.security import generate_password_hash


def resolve_auth_file_path() -> Path:
    explicit = os.getenv("SPINSENSE_AUTH_FILE", "").strip()
    if explicit:
        return Path(explicit)
    return Path(__file__).resolve().parent.parent / "local_auth.json"


def get_auth_file_stamp(path: Path | None = None) -> tuple[int, int] | None:
    target = path or resolve_auth_file_path()
    try:
        st = target.stat()
    except OSError:
        return None
    if not target.is_file():
        return None
    return (int(st.st_mtime_ns), int(st.st_size))


def load_local_auth_file(path: Path | None = None) -> dict[str, str]:
    target = path or resolve_auth_file_path()
    if not target.is_file():
        return {}
    try:
        raw = json.loads(target.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return {}
        return {str(k): str(v) for k, v in raw.items() if isinstance(v, str)}
    except Exception:
        return {}


def read_env_auth_defaults(env_path: Path | None = None) -> dict[str, str]:
    """Read auth keys from .env when migrating or seeding local_auth.json."""
    target = env_path or (resolve_auth_file_path().parent / ".env")
    if not target.is_file():
        return {}
    parsed: dict[str, str] = {}
    try:
        for line in target.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            key, val = stripped.split("=", 1)
            key = key.strip()
            val = val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
                val = val[1:-1]
            parsed[key] = val
    except OSError:
        return {}
    return {
        "staff_username": parsed.get("SPINSENSE_STAFF_USERNAME", ""),
        "staff_password_hash": parsed.get("SPINSENSE_STAFF_PASSWORD_HASH", ""),
        "installer_code_hash": (
            parsed.get("SPINSENSE_INSTALLER_CODE_HASH", "")
            or parsed.get("SPINSENSE_SETUP_PASSWORD_HASH", "")
        ),
        "setup_username": parsed.get("SPINSENSE_SETUP_USERNAME", ""),
        "setup_csrf_secret": parsed.get("SPINSENSE_SETUP_CSRF_SECRET", ""),
        "session_secret": parsed.get("SPINSENSE_STAFF_SESSION_SECRET", ""),
    }


def save_local_auth_file(data: dict[str, Any], path: Path | None = None) -> Path:
    target = path or resolve_auth_file_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    clean = {str(k): str(v) for k, v in data.items() if v is not None and str(v) != ""}
    payload = json.dumps(clean, indent=2, sort_keys=True) + "\n"

    fd, tmp_name = tempfile.mkstemp(prefix=".local_auth_", suffix=".tmp", dir=str(target.parent))
    try:
        try:
            os.chmod(tmp_name, 0o600)
        except OSError:
            pass
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_name, target)
        try:
            os.chmod(target, 0o600)
        except OSError:
            pass
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return target


def effective_credentials(
    *,
    env_staff_user: str = "",
    env_staff_hash: str = "",
    env_installer_code_hash: str = "",
    env_setup_user: str = "",
    env_setup_hash: str = "",
    env_setup_csrf: str = "",
    env_session_secret: str = "",
    path: Path | None = None,
) -> dict[str, str]:
    """Return effective credentials with local_auth.json overriding .env when present."""
    stored = load_local_auth_file(path)
    installer_hash = (
        stored.get("installer_code_hash")
        or stored.get("setup_password_hash")
        or env_installer_code_hash
        or env_setup_hash
    )
    return {
        "staff_username": stored.get("staff_username") or env_staff_user,
        "staff_password_hash": stored.get("staff_password_hash") or env_staff_hash,
        "installer_code_hash": installer_hash,
        "setup_password_hash": installer_hash,
        "setup_username": stored.get("setup_username") or env_setup_user,
        "setup_csrf_secret": stored.get("setup_csrf_secret") or env_setup_csrf,
        "session_secret": stored.get("session_secret") or env_session_secret,
    }


def is_first_time_setup_needed(creds: dict[str, str]) -> bool:
    """True when either staff credentials or installer authorization code is unconfigured."""
    has_staff = bool(creds.get("staff_username") and creds.get("staff_password_hash"))
    has_installer_code = bool(creds.get("installer_code_hash") or creds.get("setup_password_hash"))
    return not (has_staff and has_installer_code)


def initialize_local_auth(
    *,
    staff_username: str,
    staff_password: str,
    installer_code: str = "",
    setup_username: str = "",
    setup_password: str = "",
    existing_session_secret: str = "",
    existing_csrf_secret: str = "",
    path: Path | None = None,
) -> dict[str, str]:
    code_secret = installer_code or setup_password
    if not code_secret:
        raise ValueError("Installer authorization code is required")
    data = {
        "staff_username": staff_username.strip(),
        "staff_password_hash": generate_password_hash(staff_password),
        "installer_code_hash": generate_password_hash(code_secret),
        "setup_csrf_secret": existing_csrf_secret or secrets.token_hex(32),
        "session_secret": existing_session_secret or secrets.token_hex(32),
    }
    if setup_username.strip():
        data["setup_username"] = setup_username.strip()
    save_local_auth_file(data, path=path)
    return {
        **data,
        "setup_password_hash": data["installer_code_hash"],
    }
