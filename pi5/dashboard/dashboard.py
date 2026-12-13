import json
import logging
import os
import sys
import base64
import hashlib
import hmac
import math
import re
import secrets
import threading
import time
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from decimal import Decimal
import uuid
from functools import wraps
from typing import Any, Dict, List, Optional
from flask import Flask, jsonify, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash
from werkzeug.exceptions import NotFound
from werkzeug.middleware.proxy_fix import ProxyFix
try:
    import pymysql
    from pymysql.cursors import DictCursor
except ImportError:
    pymysql = None
    DictCursor = None
try:
    import requests
except ImportError:
    requests = None

# Add parent directory to path to allow importing gateway_config
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
try:
    import gateway_config
except ImportError:
    from pi5 import gateway_config
try:
    import demo_checkout
except ImportError:
    from pi5 import demo_checkout
try:
    import lpg_interpreter
except ImportError:
    from pi5 import lpg_interpreter

try:
    import local_auth
except ImportError:
    from pi5.dashboard import local_auth

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("spinsense.dashboard")

app = Flask(__name__, template_folder=".")
app.config["MAX_CONTENT_LENGTH"] = 4096
app.config.update(
    SECRET_KEY=os.getenv("SPINSENSE_STAFF_SESSION_SECRET") or None,
    PERMANENT_SESSION_LIFETIME=timedelta(minutes=30),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Strict",
)

TRUSTED_LOCAL_PROXY_PEERS = frozenset({"127.0.0.1", "::1", "10.42.0.1"})


class _TrustedLocalProxyFix:
    """Honor X-Forwarded-* headers only from a co-located proxy (e.g., Tailscale Serve)."""

    def __init__(self, wsgi_app):
        self._raw_app = wsgi_app
        self._proxy_app = ProxyFix(wsgi_app, x_for=1, x_proto=1, x_host=1)

    def __call__(self, environ, start_response):
        peer = str(environ.get("REMOTE_ADDR") or "").strip()
        if peer in TRUSTED_LOCAL_PROXY_PEERS:
            return self._proxy_app(environ, start_response)
        return self._raw_app(environ, start_response)


if os.getenv("SPINSENSE_TRUST_LOCAL_PROXY", "").strip() == "1":
    app.wsgi_app = _TrustedLocalProxyFix(app.wsgi_app)

# --- Configuration ---
DB_HOST = os.getenv("SPINSENSE_DB_HOST", "localhost")
DB_USER = os.getenv("SPINSENSE_DB_USER", "edge_user")
DB_PASSWORD = os.getenv("SPINSENSE_DB_PASSWORD", "")
DB_NAME = os.getenv("SPINSENSE_DB_NAME", "edge_iot")
CLOUD_API_BASE = os.getenv("SPINSENSE_CLOUD_BASE", "").rstrip("/")
_INITIAL_CREDS = local_auth.effective_credentials(
    env_staff_user=os.getenv("SPINSENSE_STAFF_USERNAME", ""),
    env_staff_hash=os.getenv("SPINSENSE_STAFF_PASSWORD_HASH", ""),
    env_installer_code_hash=os.getenv("SPINSENSE_INSTALLER_CODE_HASH", ""),
    env_setup_user=os.getenv("SPINSENSE_SETUP_USERNAME", ""),
    env_setup_hash=os.getenv("SPINSENSE_SETUP_PASSWORD_HASH", ""),
    env_setup_csrf=os.getenv("SPINSENSE_SETUP_CSRF_SECRET", ""),
    env_session_secret=os.getenv("SPINSENSE_STAFF_SESSION_SECRET", ""),
)
if _INITIAL_CREDS["session_secret"] and not app.secret_key:
    app.secret_key = _INITIAL_CREDS["session_secret"]

SETUP_USERNAME = _INITIAL_CREDS["setup_username"]
INSTALLER_CODE_HASH = _INITIAL_CREDS["installer_code_hash"]
SETUP_CSRF_SECRET = _INITIAL_CREDS["setup_csrf_secret"]
STAFF_USERNAME = _INITIAL_CREDS["staff_username"]
STAFF_PASSWORD_HASH = _INITIAL_CREDS["staff_password_hash"]
LOCAL_CONTROLS_ENABLED = False
_AUTH_FILE_STATE: Optional[tuple[str, Optional[tuple[int, int]]]] = (
    str(local_auth.resolve_auth_file_path()),
    local_auth.get_auth_file_stamp(),
)


def _active_installer_code_hash() -> str:
    return INSTALLER_CODE_HASH


def _current_creds() -> dict[str, str]:
    return {
        "staff_username": STAFF_USERNAME,
        "staff_password_hash": STAFF_PASSWORD_HASH,
        "installer_code_hash": INSTALLER_CODE_HASH,
        "setup_username": SETUP_USERNAME,
        "setup_csrf_secret": SETUP_CSRF_SECRET,
        "session_secret": str(app.secret_key or ""),
    }


def _apply_credentials(creds: dict[str, str]) -> None:
    global STAFF_USERNAME, STAFF_PASSWORD_HASH, SETUP_USERNAME, INSTALLER_CODE_HASH, SETUP_CSRF_SECRET
    STAFF_USERNAME = creds.get("staff_username", STAFF_USERNAME)
    STAFF_PASSWORD_HASH = creds.get("staff_password_hash", STAFF_PASSWORD_HASH)
    SETUP_USERNAME = creds.get("setup_username", SETUP_USERNAME)
    INSTALLER_CODE_HASH = creds.get("installer_code_hash") or creds.get("setup_password_hash") or INSTALLER_CODE_HASH
    SETUP_CSRF_SECRET = creds.get("setup_csrf_secret", SETUP_CSRF_SECRET)
    if creds.get("session_secret"):
        app.secret_key = creds["session_secret"]


def _sync_credentials_from_disk() -> None:
    """Reload credentials immediately when local_auth.json changes externally on disk (e.g., via SSH CLI)."""
    global _AUTH_FILE_STATE
    auth_path = local_auth.resolve_auth_file_path()
    stamp = local_auth.get_auth_file_stamp(auth_path)
    state = (str(auth_path), stamp)
    if state == _AUTH_FILE_STATE:
        return
    if stamp is None:
        _AUTH_FILE_STATE = state
        return
    env_defaults = local_auth.read_env_auth_defaults(auth_path.parent / ".env")
    creds = local_auth.effective_credentials(
        env_staff_user=os.getenv("SPINSENSE_STAFF_USERNAME", "") or env_defaults.get("staff_username", ""),
        env_staff_hash=os.getenv("SPINSENSE_STAFF_PASSWORD_HASH", "") or env_defaults.get("staff_password_hash", ""),
        env_installer_code_hash=os.getenv("SPINSENSE_INSTALLER_CODE_HASH", "") or env_defaults.get("installer_code_hash", ""),
        env_setup_user=os.getenv("SPINSENSE_SETUP_USERNAME", "") or env_defaults.get("setup_username", ""),
        env_setup_hash=os.getenv("SPINSENSE_SETUP_PASSWORD_HASH", ""),
        env_setup_csrf=os.getenv("SPINSENSE_SETUP_CSRF_SECRET", "") or env_defaults.get("setup_csrf_secret", ""),
        env_session_secret=os.getenv("SPINSENSE_STAFF_SESSION_SECRET", "") or env_defaults.get("session_secret", ""),
        path=auth_path,
    )
    _apply_credentials(creds)
    _AUTH_FILE_STATE = (str(auth_path), local_auth.get_auth_file_stamp(auth_path))
    with _LOGIN_LOCK:
        _FAILED_LOGINS.clear()
        _STAFF_FAILED_LOGINS.clear()
_FAILED_LOGINS: Dict[str, list[float]] = {}
_STAFF_FAILED_LOGINS: Dict[str, list[float]] = {}
_LOGIN_LOCK = threading.Lock()
_DEMO_ATTEMPTS: Dict[str, list[float]] = {}


def _retired_local_action(message: str):
    return jsonify({"error": message}), 410


def _telemetry_history_query(
    category: str,
    period: str,
    delivery: str,
    page_value: str,
    now: datetime,
) -> tuple[str, str, str, Optional[datetime], int]:
    if (
        category not in ("lpg", "machine")
        or period not in ("all", "today", "week", "month")
        or delivery not in ("all", "pending", "quarantined")
        or not re.fullmatch(r"[1-9][0-9]{0,5}", page_value)
    ):
        raise ValueError("Invalid local records filter")
    page = int(page_value)
    if period == "all":
        return category, period, delivery, None, page
    if period == "today":
        local = now.astimezone(ZoneInfo("Asia/Kuala_Lumpur"))
        start = local.replace(hour=0, minute=0, second=0, microsecond=0)
    else:
        start = now - timedelta(days=7 if period == "week" else 30)
    return category, period, delivery, start.astimezone(timezone.utc).replace(tzinfo=None), page


def _staff_configured() -> bool:
    return bool(app.secret_key and STAFF_USERNAME and STAFF_PASSWORD_HASH)


def _staff_auth_required(handler):
    @wraps(handler)
    def protected(*args, **kwargs):
        if not _staff_configured():
            return jsonify({"error": "Local staff access is not configured"}), 503
        if session.get("staff") is not True or session.get("staff_expires_at", 0) <= time.time():
            session.clear()
            if request.path.startswith("/api/"):
                return jsonify({"error": "Local staff login required"}), 401
            return redirect(url_for("staff_login", next=request.path))
        return handler(*args, **kwargs)
    return protected


def _staff_csrf() -> str:
    if "staff_csrf" not in session:
        session["staff_csrf"] = secrets.token_urlsafe(32)
    return session["staff_csrf"]


def _valid_staff_csrf() -> bool:
    supplied = request.form.get("csrf_token", "") or request.headers.get("X-Staff-CSRF", "")
    expected = session.get("staff_csrf", "")
    origin = request.headers.get("Origin", "")
    return bool(expected and hmac.compare_digest(supplied, expected)
                and origin == request.host_url.rstrip("/"))


def _is_installer_session_valid() -> bool:
    return bool(
        session.get("installer") is True
        and session.get("installer_expires_at", 0) > time.time()
    )


def _setup_auth_required(handler):
    @wraps(handler)
    def protected(*args, **kwargs):
        _sync_credentials_from_disk()
        installer_hash = _active_installer_code_hash()
        if not all((installer_hash, SETUP_CSRF_SECRET)):
            return jsonify({"error": "Local setup is not configured"}), 503
        if _is_installer_session_valid():
            return handler(*args, **kwargs)
        address = request.remote_addr or "unknown"
        now = time.monotonic()
        authorization = request.headers.get("Authorization", "")
        with _LOGIN_LOCK:
            recent = [stamp for stamp in _FAILED_LOGINS.get(address, []) if now - stamp < 900]
            _FAILED_LOGINS[address] = recent
            if authorization and len(recent) >= 10:
                return jsonify({"error": "Too many setup login attempts"}), 429
        authorized = False
        try:
            scheme, encoded = authorization.split(" ", 1)
            scheme_lower = scheme.lower()
            if scheme_lower == "bearer":
                authorized = bool(encoded and check_password_hash(installer_hash, encoded.strip()))
            elif scheme_lower == "basic":
                username, password = base64.b64decode(encoded, validate=True).decode("utf-8").split(":", 1)
                user_ok = not SETUP_USERNAME or secrets.compare_digest(username, SETUP_USERNAME) or username == "installer"
                authorized = bool(user_ok and password and check_password_hash(installer_hash, password))
        except (ValueError, UnicodeDecodeError):
            authorized = False
        if not authorized:
            if authorization:
                with _LOGIN_LOCK:
                    _FAILED_LOGINS.setdefault(address, []).append(now)
            response = jsonify({"error": "Installer authorization required"})
            response.status_code = 401
            accept = request.headers.get("Accept", "")
            if "application/json" not in accept and request.headers.get("X-Requested-With") != "fetch":
                response.headers["WWW-Authenticate"] = 'Basic realm="SpinSense gateway setup"'
            return response
        return handler(*args, **kwargs)
    return protected


def _csrf_token() -> str:
    period = int(time.time() // 300)
    return hmac.new(SETUP_CSRF_SECRET.encode(), f"installer:{period}".encode(), hashlib.sha256).hexdigest()


def _valid_csrf() -> bool:
    origin = request.headers.get("Origin", "")
    if origin != request.host_url.rstrip("/"):
        return False
    supplied = request.headers.get("X-Setup-CSRF", "")
    period = int(time.time() // 300)
    for candidate in (period, period - 1):
        expected = hmac.new(SETUP_CSRF_SECRET.encode(), f"installer:{candidate}".encode(), hashlib.sha256).hexdigest()
        if hmac.compare_digest(supplied, expected):
            return True
    return False

# In-memory cached fingerprint for display on Pi dashboard
_CLAIM_CACHE: Dict[str, Any] = {}


def get_db_connection():
    if not DB_PASSWORD:
        raise RuntimeError("Pi database credential is not configured")
    return pymysql.connect(
        host=DB_HOST,
        user=DB_USER,
        password=DB_PASSWORD,
        database=DB_NAME,
        cursorclass=DictCursor,
        connect_timeout=5,
        init_command="SET time_zone = '+00:00'",
    )


def safe_parse_payload(payload_str):
    if isinstance(payload_str, dict):
        return payload_str
    if isinstance(payload_str, str):
        try:
            return json.loads(payload_str)
        except json.JSONDecodeError:
            return {"error": "corrupted_payload"}
    return {}


def _local_gateway_binding(conn) -> Dict[str, Any]:
    stored = gateway_config.get_stored_gateway_credentials()
    return gateway_config.load_gateway_db_state(conn, stored[0] if stored else None)


def _demo_binding(conn):
    binding = _local_gateway_binding(conn)
    if not binding.get("gateway_id"):
        raise ValueError("Gateway is not initialized")
    return binding


def _demo_token(token):
    if not re.fullmatch(r"[A-Za-z0-9_-]{40,64}", token):
        raise NotFound()
    return token


def _demo_form_token(token):
    if not app.secret_key:
        raise RuntimeError("Local checkout signing is not configured")
    return hmac.new(app.secret_key.encode(), f"demo-confirm:{token}".encode(), hashlib.sha256).hexdigest()


@app.route("/demo/new", methods=["GET", "POST"])
@_staff_auth_required
def demo_new():
    return _retired_local_action("Local demo creation is retired; use machine QR checkout or the SpinSense web app.")


@app.route("/demo/checkout/<token>", methods=["GET", "POST"])
def demo_checkout_page(token):
    _demo_token(token)
    response_headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
    if request.method == "POST":
        if not hmac.compare_digest(request.form.get("csrf_token", ""), _demo_form_token(token)):
            return jsonify({"error": "Invalid checkout request"}), 403, response_headers
        address = request.remote_addr or "unknown"
        now = time.monotonic()
        with _LOGIN_LOCK:
            recent = [t for t in _DEMO_ATTEMPTS.get(address, []) if now - t < 300]
            if len(recent) >= 10:
                return jsonify({"error": "Try again later"}), 429, response_headers
            _DEMO_ATTEMPTS[address] = recent + [now]
    try:
        conn = get_db_connection()
        try:
            checkout = demo_checkout.read(conn, token)
            if not checkout:
                raise NotFound()
            binding = _demo_binding(conn)
            if checkout["gateway_id"] != binding["gateway_id"]:
                raise NotFound()
            with conn.cursor() as cursor:
                cursor.execute("SELECT state_payload FROM machine_presence WHERE gateway_id=%s AND source_id=%s",
                               (binding["gateway_id"], checkout["source_id"]))
                current = cursor.fetchone()
            state = safe_parse_payload(current["state_payload"]) if current else {}
            program = state.get("programs", {}).get(checkout["program_id"], {}) if isinstance(state, dict) else {}
            checkout["program_name"] = program.get("name") or checkout["program_id"].title()
            if request.method == "POST":
                demo_checkout.confirm(conn, token, binding["gateway_id"])
                response = redirect(url_for("demo_checkout_page", token=token), code=303)
                response.headers.update(response_headers)
                return response
        finally:
            conn.close()
    except ValueError as error:
        return jsonify({"error": str(error)}), 409, response_headers
    except NotFound:
        raise
    except Exception:
        logger.exception("Could not process demo checkout")
        return jsonify({"error": "Checkout service unavailable"}), 503, response_headers
    expired = checkout["expires_at"] <= datetime.now(timezone.utc).replace(tzinfo=None)
    return render_template("demo_checkout.html", checkout=checkout, token=token,
                           csrf_token=_demo_form_token(token), expired=expired), 200, response_headers


@app.route("/demo/checkout/<token>/qr.svg")
def demo_checkout_qr(token):
    _demo_token(token)
    conn = get_db_connection()
    try:
        checkout = demo_checkout.read(conn, token)
        if not checkout or checkout["gateway_id"] != _demo_binding(conn)["gateway_id"]:
            raise NotFound()
    finally:
        conn.close()
    import qrcode
    import qrcode.image.svg
    image = qrcode.make(f"http://10.42.0.1:5000/demo/checkout/{token}",
                        image_factory=qrcode.image.svg.SvgPathImage, border=3)
    from io import BytesIO
    output = BytesIO()
    image.save(output)
    return output.getvalue(), 200, {"Content-Type": "image/svg+xml", "Cache-Control": "no-store",
                                     "Referrer-Policy": "no-referrer"}


@app.route("/")
@_staff_auth_required
def index():
    return render_template("index.html", page="overview", staff_csrf=_staff_csrf())


@app.route("/machines")
@_staff_auth_required
def machines_page():
    return render_template("index.html", page="machines", staff_csrf=_staff_csrf())


@app.route("/lpg-safety")
@_staff_auth_required
def safety_page():
    return render_template("index.html", page="safety", staff_csrf=_staff_csrf())


@app.route("/setup", methods=["GET", "POST"])
def first_time_setup():
    global _AUTH_FILE_STATE
    _sync_credentials_from_disk()
    if not local_auth.is_first_time_setup_needed(_current_creds()):
        if request.method == "GET":
            return redirect(url_for("staff_login"))
        return jsonify({"error": "First-time setup is already completed."}), 403

    if request.method == "GET":
        return render_template("setup.html")

    origin = request.headers.get("Origin", "")
    if origin and origin != request.host_url.rstrip("/"):
        return jsonify({"error": "Invalid request origin."}), 403

    payload = request.get_json(silent=True) or {}
    staff_user = str(payload.get("staff_username") or "").strip()
    staff_pass = str(payload.get("staff_password") or "")
    installer_code = str(payload.get("installer_code") or payload.get("setup_password") or "").strip()

    if len(staff_user) < 2 or len(staff_user) > 64:
        return jsonify({"error": "Staff username must be 2–64 characters."}), 422
    if len(staff_pass) < 8:
        return jsonify({"error": "Staff password must be at least 8 characters."}), 422
    if len(installer_code) < 8:
        return jsonify({"error": "Installer code must be at least 8 characters."}), 422

    creds = local_auth.initialize_local_auth(
        staff_username=staff_user,
        staff_password=staff_pass,
        installer_code=installer_code,
        existing_session_secret=str(app.secret_key or ""),
        existing_csrf_secret=SETUP_CSRF_SECRET,
    )
    _apply_credentials(creds)
    auth_path = local_auth.resolve_auth_file_path()
    _AUTH_FILE_STATE = (str(auth_path), local_auth.get_auth_file_stamp(auth_path))
    return jsonify({"configured": True, "message": "Local staff credentials and installer code saved."}), 201


@app.route("/login", methods=["GET", "POST"])
def staff_login():
    _sync_credentials_from_disk()
    if not _staff_configured():
        if request.method == "GET" and local_auth.is_first_time_setup_needed(_current_creds()):
            return redirect(url_for("first_time_setup"))
        return jsonify({"error": "Local staff access is not configured"}), 503
    destination = request.values.get("next", "/")
    if destination not in ("/", "/machines", "/lpg-safety"):
        destination = "/"
    if request.method == "GET":
        if session.get("staff") is True and session.get("staff_expires_at", 0) > time.time():
            return redirect(destination)
        return render_template("login.html", csrf_token=_staff_csrf(), destination=destination)
    if not _valid_staff_csrf():
        return jsonify({"error": "Invalid login request"}), 403
    address = request.remote_addr or "unknown"
    now = time.monotonic()
    with _LOGIN_LOCK:
        recent = [stamp for stamp in _STAFF_FAILED_LOGINS.get(address, []) if now - stamp < 900]
        _STAFF_FAILED_LOGINS[address] = recent
        if len(recent) >= 10:
            return render_template("login.html", csrf_token=_staff_csrf(), destination=destination,
                                   error="Too many attempts. Try again later."), 429
    username = request.form.get("username", "")
    password = request.form.get("password", "")
    if not (secrets.compare_digest(username, STAFF_USERNAME) and check_password_hash(STAFF_PASSWORD_HASH, password)):
        with _LOGIN_LOCK:
            _STAFF_FAILED_LOGINS.setdefault(address, []).append(now)
        return render_template("login.html", csrf_token=_staff_csrf(), destination=destination,
                               error="Incorrect local staff credentials."), 401
    with _LOGIN_LOCK:
        _STAFF_FAILED_LOGINS.pop(address, None)
    session.clear()
    session["staff"] = True
    session["staff_expires_at"] = time.time() + 1800
    session.permanent = True
    _staff_csrf()
    return redirect(destination)


@app.route("/login/reset-staff", methods=["POST"])
def staff_password_reset_with_installer_code():
    global _AUTH_FILE_STATE
    _sync_credentials_from_disk()
    installer_hash = _active_installer_code_hash()
    if not (_staff_configured() and installer_hash):
        return jsonify({"error": "Local staff access is not configured"}), 503
    destination = request.form.get("next", "/")
    if destination not in ("/", "/machines", "/lpg-safety"):
        destination = "/"
    if not _valid_staff_csrf():
        return jsonify({"error": "Invalid password reset request"}), 403

    address = request.remote_addr or "unknown"
    now = time.monotonic()
    with _LOGIN_LOCK:
        recent = [stamp for stamp in _FAILED_LOGINS.get(address, []) if now - stamp < 900]
        _FAILED_LOGINS[address] = recent
        if len(recent) >= 10:
            return render_template(
                "login.html",
                csrf_token=_staff_csrf(),
                destination=destination,
                reset_open=True,
                reset_error="Too many recovery attempts. Try again later.",
            ), 429

    installer_code = str(request.form.get("installer_code") or "").strip()
    new_password = str(request.form.get("new_password") or "")
    new_username = str(request.form.get("new_username") or "").strip()

    if not (installer_code and check_password_hash(installer_hash, installer_code)):
        with _LOGIN_LOCK:
            _FAILED_LOGINS.setdefault(address, []).append(now)
        return render_template(
            "login.html",
            csrf_token=_staff_csrf(),
            destination=destination,
            reset_open=True,
            reset_error="Incorrect installer code.",
        ), 401

    if new_username and (len(new_username) < 2 or len(new_username) > 64):
        return render_template(
            "login.html",
            csrf_token=_staff_csrf(),
            destination=destination,
            reset_open=True,
            reset_error="Username must be 2–64 characters.",
        ), 422
    if len(new_password) < 8:
        return render_template(
            "login.html",
            csrf_token=_staff_csrf(),
            destination=destination,
            reset_open=True,
            reset_error="New password must be at least 8 characters.",
        ), 422

    from werkzeug.security import generate_password_hash

    updated_creds = _current_creds()
    if new_username:
        updated_creds["staff_username"] = new_username
    updated_creds["staff_password_hash"] = generate_password_hash(new_password)
    if not updated_creds.get("session_secret"):
        updated_creds["session_secret"] = secrets.token_hex(32)
    if not updated_creds.get("setup_csrf_secret"):
        updated_creds["setup_csrf_secret"] = secrets.token_hex(32)

    local_auth.save_local_auth_file(updated_creds)
    _apply_credentials(updated_creds)
    auth_path = local_auth.resolve_auth_file_path()
    _AUTH_FILE_STATE = (str(auth_path), local_auth.get_auth_file_stamp(auth_path))
    with _LOGIN_LOCK:
        _FAILED_LOGINS.pop(address, None)
        _STAFF_FAILED_LOGINS.pop(address, None)
    session.pop("staff", None)
    session.pop("staff_expires_at", None)
    return render_template(
        "login.html",
        csrf_token=_staff_csrf(),
        destination=destination,
        reset_success=f"Local staff password updated for {STAFF_USERNAME}. Sign in below.",
    ), 200


@app.route("/logout", methods=["POST"])
@_staff_auth_required
def staff_logout():
    if not _valid_staff_csrf():
        return jsonify({"error": "Invalid logout request"}), 403
    session.clear()
    return redirect(url_for("staff_login"))


@app.route("/api/setup/login", methods=["GET", "POST"])
@app.route("/api/setup/unlock", methods=["GET", "POST"])
def setup_login():
    _sync_credentials_from_disk()
    if request.method == "GET":
        return redirect("/?setup=1")

    installer_hash = _active_installer_code_hash()
    if not all((installer_hash, SETUP_CSRF_SECRET)):
        return jsonify({"error": "Local setup is not configured"}), 503

    origin = request.headers.get("Origin", "")
    if origin and origin != request.host_url.rstrip("/"):
        return jsonify({"error": "Invalid request origin."}), 403

    address = request.remote_addr or "unknown"
    now = time.monotonic()
    with _LOGIN_LOCK:
        recent = [stamp for stamp in _FAILED_LOGINS.get(address, []) if now - stamp < 900]
        _FAILED_LOGINS[address] = recent
        if len(recent) >= 10:
            return jsonify({"error": "Too many unlock attempts. Try again later."}), 429

    payload = request.get_json(silent=True) or {}
    code = str(payload.get("code") or payload.get("password") or "").strip()
    if not (code and check_password_hash(installer_hash, code)):
        with _LOGIN_LOCK:
            _FAILED_LOGINS.setdefault(address, []).append(now)
        return jsonify({"error": "Incorrect installer code."}), 401

    with _LOGIN_LOCK:
        _FAILED_LOGINS.pop(address, None)
    session["installer"] = True
    session["installer_expires_at"] = time.time() + 1800
    session.permanent = True
    return jsonify({"authenticated": True, "csrf_token": _csrf_token()}), 200


@app.route("/api/setup/logout", methods=["POST"])
def setup_logout():
    origin = request.headers.get("Origin", "")
    if origin and origin != request.host_url.rstrip("/"):
        return jsonify({"error": "Invalid request origin."}), 403
    session.pop("installer", None)
    session.pop("installer_expires_at", None)
    return jsonify({"authenticated": False}), 200


@app.route("/api/setup/reset-passwords", methods=["POST"])
@_setup_auth_required
def reset_local_passwords():
    global _AUTH_FILE_STATE
    if not _valid_csrf():
        return jsonify({"error": "Invalid or expired setup token. Please unlock gateway setup again."}), 403

    payload = request.get_json(silent=True) or {}
    target = str(payload.get("target") or "").strip().lower()
    new_secret = str(payload.get("new_password") or payload.get("new_code") or "")
    new_username = str(payload.get("new_username") or "").strip()
    current_code = str(payload.get("current_code") or payload.get("current_password") or "").strip()

    if target not in ("staff", "installer"):
        return jsonify({"error": "Select either 'staff' credentials or 'installer' code."}), 422
    if target == "installer":
        new_secret = new_secret.strip()
    if len(new_secret) < 8:
        label = "New installer code" if target == "installer" else "New staff password"
        return jsonify({"error": f"{label} must be at least 8 characters."}), 422
    if target == "staff" and new_username and (len(new_username) < 2 or len(new_username) > 64):
        return jsonify({"error": "Staff username must be 2–64 characters."}), 422

    from werkzeug.security import generate_password_hash

    updated_creds = _current_creds()
    installer_hash = _active_installer_code_hash()
    if target == "installer":
        if not (current_code and check_password_hash(installer_hash, current_code)):
            return jsonify({"error": "Current installer code is incorrect."}), 401
        updated_creds["installer_code_hash"] = generate_password_hash(new_secret)
        updated_creds.pop("setup_username", None)
        updated_creds.pop("setup_password_hash", None)
        message = "Installer code updated."
    else:
        if new_username:
            updated_creds["staff_username"] = new_username
        updated_creds["staff_password_hash"] = generate_password_hash(new_secret)
        message = f"Staff credentials updated for {updated_creds['staff_username']}."

    if not updated_creds.get("session_secret"):
        updated_creds["session_secret"] = secrets.token_hex(32)
    if not updated_creds.get("setup_csrf_secret"):
        updated_creds["setup_csrf_secret"] = secrets.token_hex(32)

    local_auth.save_local_auth_file(updated_creds)
    _apply_credentials(updated_creds)
    auth_path = local_auth.resolve_auth_file_path()
    _AUTH_FILE_STATE = (str(auth_path), local_auth.get_auth_file_stamp(auth_path))
    with _LOGIN_LOCK:
        _FAILED_LOGINS.clear()
        _STAFF_FAILED_LOGINS.clear()
    return jsonify({
        "updated": True,
        "target": target,
        "staff_username": STAFF_USERNAME,
        "message": message,
        "csrf_token": _csrf_token(),
    }), 200


def _sync_cloud_gateway_status(
    conn, gw_id: str, cred: Optional[str], state: Dict[str, Any]
) -> Dict[str, Any]:
    """Best-effort cloud status refresh when local state is active or awaiting confirmation."""
    if (
        state.get("status") not in ("active", "awaiting_confirmation")
        or not cred
        or not CLOUD_API_BASE.startswith("https://")
    ):
        return state
    try:
        resp = requests.get(
            f"{CLOUD_API_BASE}/edge/claim-status",
            headers={"Authorization": f"Bearer {cred}"},
            timeout=3,
        )
        if resp.status_code == 200:
            cloud_data = resp.json()
            cloud_status = cloud_data.get("status")
            if cloud_status == "active":
                if state.get("status") != "active":
                    logger.info("Gateway confirmed active in cloud! Updating local DB.")
                gateway_config.save_gateway_db_state(
                    conn,
                    gw_id,
                    cloud_data.get("organization_id"),
                    cloud_data.get("branch_id"),
                    "active",
                    cloud_data.get("config_revision", state.get("config_revision", 1)),
                )
                state = gateway_config.load_gateway_db_state(conn, gw_id)
            elif cloud_status in ("expired", "revoked", "replaced"):
                if state.get("status") != cloud_status:
                    logger.warning("Gateway is %s in cloud; updating local setup status.", cloud_status)
                gateway_config.save_gateway_db_state(
                    conn,
                    gw_id,
                    cloud_data.get("organization_id") or state.get("organization_id"),
                    cloud_data.get("branch_id") or state.get("branch_id"),
                    cloud_status,
                    state.get("config_revision", 1),
                )
                if cloud_status in ("revoked", "replaced"):
                    _CLAIM_CACHE["fingerprint"] = None
                state = gateway_config.load_gateway_db_state(conn, gw_id)
            if cloud_data.get("verification_fingerprint"):
                _CLAIM_CACHE["fingerprint"] = cloud_data["verification_fingerprint"]
    except Exception as e:
        logger.debug("Could not reach cloud for claim status check: %s", e)
    return state


@app.route("/api/setup/gateway", methods=["GET"])
@_setup_auth_required
def get_gateway_setup_status():
    """Returns local pairing status and verification fingerprint."""
    try:
        conn = get_db_connection()
    except Exception as e:
        logger.error("Gateway status database connection failed: %s", e)
        return jsonify({"error": "Gateway status unavailable"}), 503

    try:
        gw_id, cred = gateway_config.get_or_create_gateway_credentials()
        state = gateway_config.load_gateway_db_state(conn, gw_id)
        state = _sync_cloud_gateway_status(conn, gw_id, cred, state)

        return jsonify({
            "status": state.get("status", "unpaired"),
            "gateway_id": gw_id,
            "branch_id": state.get("branch_id"),
            "organization_id": state.get("organization_id"),
            "config_revision": state.get("config_revision", 1),
            "verification_fingerprint": _CLAIM_CACHE.get("fingerprint"),
            "cloud_base": CLOUD_API_BASE,
            "csrf_token": _csrf_token(),
        })
    finally:
        conn.close()


@app.route("/api/setup/reset-gateway", methods=["POST"])
@_setup_auth_required
def reset_gateway_identity():
    """Rotate local gateway_id/credential to unpair cleanly for re-pairing to another branch."""
    if not _valid_csrf():
        return jsonify({"error": "Invalid setup request"}), 403
    data = request.get_json(silent=True) or {}
    clear_devices = bool(data.get("clear_devices", False))
    force = bool(data.get("force", False))

    try:
        conn = get_db_connection()
    except Exception as e:
        logger.error("Gateway reset database connection failed: %s", e)
        return jsonify({"error": "Local database unavailable"}), 503

    try:
        gw_id, cred = gateway_config.get_or_create_gateway_credentials()
        state = gateway_config.load_gateway_db_state(conn, gw_id)
        if state.get("status") in ("active", "awaiting_confirmation"):
            state = _sync_cloud_gateway_status(conn, gw_id, cred, state)
        if state.get("status") == "active" and not force:
            return jsonify({
                "error": "This gateway is still active on SpinSense Cloud. Revoke it on the branch Hardware Setup page first, or confirm Force Local Unpair.",
                "requires_force": True,
            }), 409

        reset_res = gateway_config.reset_local_gateway_identity(
            conn,
            keep_devices=not clear_devices,
        )
        _CLAIM_CACHE["fingerprint"] = None
        return jsonify({
            "status": "unpaired",
            "gateway_id": reset_res["gateway_id"],
            "branch_id": None,
            "organization_id": None,
            "keep_devices": reset_res["keep_devices"],
            "message": (
                "Gateway identity reset. Local devices were cleared and will reappear on discovery."
                if clear_devices
                else "Gateway identity reset. Local devices remain active and ready for the next branch."
            ),
        })
    except Exception:
        logger.exception("Gateway identity reset failed")
        return jsonify({"error": "Could not reset gateway identity"}), 500
    finally:
        conn.close()


@app.route("/api/setup/pair", methods=["POST"])
@_setup_auth_required
def pair_gateway():
    """Claims pairing code with cloud FastAPI and stores pending/active status."""
    if not _valid_csrf():
        return jsonify({"error": "Invalid setup request"}), 403
    if not CLOUD_API_BASE.startswith("https://"):
        return jsonify({"error": "HTTPS cloud endpoint is required"}), 503
    data = request.get_json(silent=True) or {}
    code = str(data.get("code", "")).replace("-", "").strip().upper()
    if not re.fullmatch(r"[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}", code):
        return jsonify({"error": "Enter the 12-character pairing code"}), 400

    gw_id, cred = gateway_config.get_or_create_gateway_credentials()

    try:
        conn = get_db_connection()
    except Exception as e:
        logger.error("Pairing database connection failed: %s", e)
        return jsonify({"error": "Local database unavailable"}), 503

    try:
        state = gateway_config.load_gateway_db_state(conn, gw_id)
        if state.get("status") == "active":
            state = _sync_cloud_gateway_status(conn, gw_id, cred, state)
            if state.get("status") == "active":
                return jsonify({
                    "error": "This gateway is still active on a branch. Revoke it on the SpinSense web app first.",
                }), 409

        if state.get("status") in ("revoked", "replaced", "expired"):
            reset_res = gateway_config.reset_local_gateway_identity(conn, keep_devices=True)
            gw_id = reset_res["gateway_id"]
            cred = reset_res["credential"]
            _CLAIM_CACHE["fingerprint"] = None

        # Submit claim to cloud
        claim_payload = {
            "code": code,
            "gateway_id": gw_id,
            "credential": cred,
            "label": "Pi 5 Gateway",
        }
        try:
            resp = requests.post(
                f"{CLOUD_API_BASE}/edge/claim",
                json=claim_payload,
                timeout=10,
            )
        except Exception as e:
            logger.error("Failed to connect to cloud endpoint %s/edge/claim: %s", CLOUD_API_BASE, e)
            return jsonify({"error": "Could not reach SpinSense Cloud"}), 502

        if resp.status_code != 200:
            try:
                err_msg = resp.json().get("detail", f"Cloud rejected claim (HTTP {resp.status_code})")
            except ValueError:
                err_msg = f"Cloud rejected claim (HTTP {resp.status_code})"
            return jsonify({"error": err_msg}), resp.status_code

        cloud_res = resp.json()
        status_val = cloud_res.get("status", "awaiting_confirmation")
        fingerprint = cloud_res.get("verification_fingerprint")
        _CLAIM_CACHE["fingerprint"] = fingerprint

        # Save to local database
        gateway_config.save_gateway_db_state(
            conn,
            gw_id,
            cloud_res.get("organization_id"),
            cloud_res.get("branch_id"),
            status_val,
        )

        return jsonify({
            "status": status_val,
            "verification_fingerprint": fingerprint,
            "branch_id": cloud_res.get("branch_id"),
            "confirmation_expires_at": cloud_res.get("confirmation_expires_at"),
            "message": "Code redeemed. Verify fingerprint with the branch owner.",
        })
    finally:
        conn.close()


_VALID_LOCAL_DEVICE_TYPES = frozenset({"washer", "dryer", "washer_dryer", "lpg_edge_node"})
_VALID_LOCAL_SOURCE_KINDS = frozenset({"physical", "simulated", "vendor"})
_SOURCE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,100}$")


def _validate_commissioning_payload(data: Dict[str, Any], default_label: str) -> tuple[Optional[Dict[str, Any]], Optional[str]]:
    device_type = str(data.get("device_type") or "").strip().lower()
    if device_type not in _VALID_LOCAL_DEVICE_TYPES:
        return None, "Select a valid device type (washer, dryer, washer_dryer, or lpg_edge_node)."
    source_kind = str(data.get("source_kind") or ("physical" if device_type == "lpg_edge_node" else "simulated")).strip().lower()
    if source_kind not in _VALID_LOCAL_SOURCE_KINDS:
        return None, "Select a valid source kind (physical, simulated, or vendor)."
    raw_label = str(data.get("label") if data.get("label") is not None else default_label)
    cleaned_label = " ".join(raw_label.strip().split())
    if not cleaned_label or len(cleaned_label) > 120:
        return None, "Device label must be 1 to 120 characters."
    raw_cap = data.get("capacity_kg")
    capacity_kg: Optional[float] = None
    if raw_cap not in (None, ""):
        cap_val = _finite_number(raw_cap)
        if cap_val is None or not 0.1 <= cap_val <= 500.0:
            return None, "Capacity must be between 0.1 and 500 kg."
        capacity_kg = round(cap_val, 2)
    return {
        "device_type": device_type,
        "source_kind": source_kind,
        "label": cleaned_label,
        "capacity_kg": capacity_kg,
    }, None


@app.route("/api/setup/devices", methods=["GET"])
@_setup_auth_required
def list_setup_devices():
    """Return locally commissioned devices, pending discoveries, and retired/dismissed items."""
    try:
        conn = get_db_connection()
    except Exception:
        return jsonify({"error": "Local database unavailable"}), 503
    try:
        state = gateway_config.ensure_local_gateway_binding(conn)
        gw_id = state.get("gateway_id")
        devices: List[Dict[str, Any]] = []
        retired_or_dismissed: List[Dict[str, Any]] = []
        discoveries: List[Dict[str, Any]] = []
        with conn.cursor() as cursor:
            cursor.execute(
                """SELECT source_id, cloud_device_id, device_type, source_kind, label,
                          status, capacity_kg, approval_origin, cloud_sync_state, updated_at
                   FROM device_registry
                   WHERE gateway_id=%s
                   ORDER BY CASE WHEN status='active' THEN 0 WHEN status='maintenance' THEN 1 ELSE 2 END,
                            device_type, label, source_id""",
                (gw_id,),
            )
            for row in cursor.fetchall():
                item = {
                    "source_id": row["source_id"],
                    "cloud_device_id": row.get("cloud_device_id"),
                    "device_type": row["device_type"],
                    "source_kind": row.get("source_kind") or "physical",
                    "label": row["label"],
                    "status": str(row.get("status") or "active").lower(),
                    "capacity_kg": _finite_number(row.get("capacity_kg")),
                    "approval_origin": row.get("approval_origin") or "local_pi",
                    "cloud_sync_state": row.get("cloud_sync_state") or ("synced" if row.get("cloud_device_id") else "pending_sync"),
                    "updated_at": _utc_iso(row.get("updated_at")),
                }
                if item["status"] == "retired":
                    retired_or_dismissed.append({**item, "kind": "retired"})
                else:
                    devices.append(item)

            cursor.execute(
                """SELECT d.candidate_id, d.source_id, d.proposed_type, d.evidence_quality,
                          d.first_seen_at, d.last_seen_at, d.is_synced, d.rejection_reason,
                          d.decision
                   FROM device_discoveries d
                   LEFT JOIN device_registry r
                     ON r.gateway_id=d.gateway_id AND r.source_id=d.source_id
                    AND r.status IN ('active', 'maintenance')
                   WHERE d.gateway_id=%s AND r.source_id IS NULL
                   ORDER BY d.last_seen_at DESC, d.source_id""",
                (gw_id,),
            )
            seen_retired_sources = {item["source_id"] for item in retired_or_dismissed}
            for row in cursor.fetchall():
                decision = str(row.get("decision") or "pending").lower()
                evidence = safe_parse_payload(row.get("evidence_quality"))
                if not isinstance(evidence, dict):
                    evidence = {}
                if decision == "dismissed":
                    if row["source_id"] not in seen_retired_sources:
                        retired_or_dismissed.append({
                            "kind": "dismissed",
                            "candidate_id": row["candidate_id"],
                            "source_id": row["source_id"],
                            "device_type": row.get("proposed_type") or "washer",
                            "source_kind": evidence.get("source_kind_hint") or ("physical" if row.get("proposed_type") == "lpg_edge_node" else "simulated"),
                            "label": row["source_id"],
                            "status": "dismissed",
                            "last_seen_at": _utc_iso(row.get("last_seen_at")),
                        })
                elif decision == "pending" and row["source_id"] not in seen_retired_sources:
                    discoveries.append({
                        "candidate_id": row["candidate_id"],
                        "source_id": row["source_id"],
                        "suggested_type": row.get("proposed_type"),
                        "evidence_quality": evidence,
                        "first_seen_at": _utc_iso(row.get("first_seen_at")),
                        "last_seen_at": _utc_iso(row.get("last_seen_at")),
                    })
        return jsonify({
            "gateway_status": state.get("status", "unpaired"),
            "branch_id": state.get("branch_id"),
            "devices": devices,
            "discoveries": discoveries,
            "retired_or_dismissed": retired_or_dismissed,
            "csrf_token": _csrf_token(),
        })
    finally:
        conn.close()


@app.route("/api/setup/discoveries/<candidate_id>/approve", methods=["POST"])
@_setup_auth_required
def approve_local_discovery(candidate_id: str):
    """Commission an uncommissioned local MQTT device directly on the Pi 5."""
    if not _valid_csrf():
        return jsonify({"error": "Invalid setup request"}), 403
    data = request.get_json(silent=True) or {}
    try:
        conn = get_db_connection()
    except Exception:
        return jsonify({"error": "Local database unavailable"}), 503
    try:
        state = gateway_config.ensure_local_gateway_binding(conn)
        gw_id = state["gateway_id"]
        with conn.cursor() as cursor:
            cursor.execute(
                """SELECT candidate_id, source_id, proposed_type, evidence_quality
                   FROM device_discoveries
                   WHERE gateway_id=%s AND candidate_id=%s""",
                (gw_id, candidate_id),
            )
            cand = cursor.fetchone()
            if not cand:
                return jsonify({"error": "Discovery candidate not found"}), 404
            source_id = cand["source_id"]
            if not _SOURCE_ID_RE.fullmatch(source_id or ""):
                return jsonify({"error": "Invalid discovered device identity"}), 400
            parsed, err = _validate_commissioning_payload(data, default_label=source_id)
            if err or not parsed:
                return jsonify({"error": err or "Invalid device settings"}), 400
            cursor.execute(
                """SELECT status, cloud_sync_state FROM device_registry
                   WHERE gateway_id=%s AND source_id=%s""",
                (gw_id, source_id),
            )
            existing = cursor.fetchone()
            if existing and str(existing.get("status") or "").lower() in ("active", "maintenance"):
                return jsonify({"error": "Device is already commissioned on this gateway"}), 409

            cursor.execute(
                """INSERT INTO device_registry
                   (source_id, gateway_id, cloud_device_id, device_type, source_kind, label,
                    status, capacity_kg, capabilities, config_revision,
                    approval_origin, cloud_sync_state, local_approved_at, local_approved_by)
                   VALUES (%s, %s, NULL, %s, %s, %s, 'active', %s, '{}', %s,
                           'local_pi', 'pending_sync', UTC_TIMESTAMP(), 'installer')
                   ON DUPLICATE KEY UPDATE
                       gateway_id = VALUES(gateway_id),
                       cloud_device_id = NULL,
                       device_type = VALUES(device_type),
                       source_kind = VALUES(source_kind),
                       label = VALUES(label),
                       status = 'active',
                       capacity_kg = VALUES(capacity_kg),
                       approval_origin = 'local_pi',
                       cloud_sync_state = 'pending_sync',
                       local_approved_at = UTC_TIMESTAMP(),
                       local_approved_by = 'installer',
                       updated_at = CURRENT_TIMESTAMP""",
                (
                    source_id,
                    gw_id,
                    parsed["device_type"],
                    parsed["source_kind"],
                    parsed["label"],
                    parsed["capacity_kg"],
                    int(state.get("config_revision") or 1),
                ),
            )
            cursor.execute(
                """UPDATE device_discoveries
                   SET decision='approved'
                   WHERE gateway_id=%s AND source_id=%s""",
                (gw_id, source_id),
            )
        conn.commit()
        return jsonify({
            "message": f"{parsed['label']} commissioned locally.",
            "device": {
                "source_id": source_id,
                **parsed,
                "status": "active",
                "cloud_sync_state": "pending_sync",
            },
        }), 201
    except Exception:
        conn.rollback()
        logger.exception("Local device approval failed")
        return jsonify({"error": "Could not commission device"}), 500
    finally:
        conn.close()


@app.route("/api/setup/discoveries/<candidate_id>/dismiss", methods=["POST"])
@_setup_auth_required
def dismiss_local_discovery(candidate_id: str):
    """Suppress an unwanted local discovery candidate so it does not spam the dashboard."""
    if not _valid_csrf():
        return jsonify({"error": "Invalid setup request"}), 403
    try:
        conn = get_db_connection()
    except Exception:
        return jsonify({"error": "Local database unavailable"}), 503
    try:
        state = gateway_config.ensure_local_gateway_binding(conn)
        gw_id = state["gateway_id"]
        with conn.cursor() as cursor:
            cursor.execute(
                """UPDATE device_discoveries
                   SET decision='dismissed'
                   WHERE gateway_id=%s AND candidate_id=%s""",
                (gw_id, candidate_id),
            )
            if cursor.rowcount == 0:
                conn.rollback()
                return jsonify({"error": "Discovery candidate not found"}), 404
        conn.commit()
        return jsonify({"message": "Discovery candidate dismissed."})
    finally:
        conn.close()


@app.route("/api/setup/devices/<source_id>", methods=["PATCH"])
@_setup_auth_required
def update_local_device(source_id: str):
    """Edit a locally commissioned device BEFORE cloud sync (blocked once synced to cloud)."""
    if not _valid_csrf():
        return jsonify({"error": "Invalid setup request"}), 403
    if not _SOURCE_ID_RE.fullmatch(source_id or ""):
        return jsonify({"error": "Invalid device identity"}), 400
    data = request.get_json(silent=True) or {}
    try:
        conn = get_db_connection()
    except Exception:
        return jsonify({"error": "Local database unavailable"}), 503
    try:
        state = gateway_config.ensure_local_gateway_binding(conn)
        gw_id = state["gateway_id"]
        with conn.cursor() as cursor:
            cursor.execute(
                """SELECT source_id, status, cloud_sync_state, label
                   FROM device_registry
                   WHERE gateway_id=%s AND source_id=%s""",
                (gw_id, source_id),
            )
            row = cursor.fetchone()
            if not row:
                return jsonify({"error": "Device not found"}), 404
            if str(row.get("cloud_sync_state") or "").lower() == "synced":
                return jsonify({
                    "error": "Device is synced to SpinSense Cloud; edit or retire it in the SpinSense web app.",
                }), 409
            parsed, err = _validate_commissioning_payload(data, default_label=row.get("label") or source_id)
            if err or not parsed:
                return jsonify({"error": err or "Invalid device settings"}), 400
            cursor.execute(
                """UPDATE device_registry
                   SET device_type=%s, source_kind=%s, label=%s, capacity_kg=%s,
                       updated_at=CURRENT_TIMESTAMP
                   WHERE gateway_id=%s AND source_id=%s""",
                (
                    parsed["device_type"],
                    parsed["source_kind"],
                    parsed["label"],
                    parsed["capacity_kg"],
                    gw_id,
                    source_id,
                ),
            )
        conn.commit()
        return jsonify({"message": f"Updated {parsed['label']}.", "device": {"source_id": source_id, **parsed}})
    finally:
        conn.close()


@app.route("/api/setup/devices/<source_id>/retire", methods=["POST"])
@_setup_auth_required
def retire_local_device(source_id: str):
    """Retire a pre-sync local device on Pi (once synced to cloud, retire in Web App)."""
    if not _valid_csrf():
        return jsonify({"error": "Invalid setup request"}), 403
    if not _SOURCE_ID_RE.fullmatch(source_id or ""):
        return jsonify({"error": "Invalid device identity"}), 400
    try:
        conn = get_db_connection()
    except Exception:
        return jsonify({"error": "Local database unavailable"}), 503
    try:
        state = gateway_config.ensure_local_gateway_binding(conn)
        gw_id = state["gateway_id"]
        with conn.cursor() as cursor:
            cursor.execute(
                """SELECT source_id, status, cloud_sync_state
                   FROM device_registry
                   WHERE gateway_id=%s AND source_id=%s""",
                (gw_id, source_id),
            )
            row = cursor.fetchone()
            if not row:
                return jsonify({"error": "Device not found"}), 404
            if str(row.get("cloud_sync_state") or "").lower() == "synced":
                return jsonify({
                    "error": "Device is synced to SpinSense Cloud; retire it from the SpinSense web app.",
                }), 409
            cursor.execute(
                """UPDATE device_registry
                   SET status='retired', updated_at=CURRENT_TIMESTAMP
                   WHERE gateway_id=%s AND source_id=%s""",
                (gw_id, source_id),
            )
        conn.commit()
        return jsonify({"message": f"Retired {source_id} locally."})
    finally:
        conn.close()


@app.route("/api/setup/devices/<source_id>/recommission", methods=["POST"])
@_setup_auth_required
def recommission_local_device(source_id: str):
    """Explicitly re-commission a retired device or dismissed discovery candidate on Pi."""
    if not _valid_csrf():
        return jsonify({"error": "Invalid setup request"}), 403
    if not _SOURCE_ID_RE.fullmatch(source_id or ""):
        return jsonify({"error": "Invalid device identity"}), 400
    data = request.get_json(silent=True) or {}
    try:
        conn = get_db_connection()
    except Exception:
        return jsonify({"error": "Local database unavailable"}), 503
    try:
        state = gateway_config.ensure_local_gateway_binding(conn)
        gw_id = state["gateway_id"]
        with conn.cursor() as cursor:
            cursor.execute(
                """SELECT source_id, device_type, source_kind, label, capacity_kg, status
                   FROM device_registry
                   WHERE gateway_id=%s AND source_id=%s""",
                (gw_id, source_id),
            )
            reg = cursor.fetchone()
            if reg and str(reg.get("status") or "").lower() in ("active", "maintenance"):
                return jsonify({"error": "Device is already active on this gateway"}), 409
            cursor.execute(
                """SELECT source_id, proposed_type, evidence_quality
                   FROM device_discoveries
                   WHERE gateway_id=%s AND source_id=%s""",
                (gw_id, source_id),
            )
            disc = cursor.fetchone()
            if not reg and not disc:
                return jsonify({"error": "Retired or dismissed device not found"}), 404
            evidence = safe_parse_payload(disc.get("evidence_quality")) if disc else {}
            if not isinstance(evidence, dict):
                evidence = {}
            merged = {
                "device_type": data.get("device_type") or (reg.get("device_type") if reg else None) or (disc.get("proposed_type") if disc else None) or "washer",
                "source_kind": data.get("source_kind") or (reg.get("source_kind") if reg else None) or evidence.get("source_kind_hint") or "simulated",
                "label": data.get("label") or (reg.get("label") if reg else None) or source_id,
                "capacity_kg": data.get("capacity_kg") if "capacity_kg" in data else (reg.get("capacity_kg") if reg else None),
            }
            parsed, err = _validate_commissioning_payload(merged, default_label=source_id)
            if err or not parsed:
                return jsonify({"error": err or "Invalid device settings"}), 400
            cursor.execute(
                """INSERT INTO device_registry
                   (source_id, gateway_id, cloud_device_id, device_type, source_kind, label,
                    status, capacity_kg, capabilities, config_revision,
                    approval_origin, cloud_sync_state, local_approved_at, local_approved_by)
                   VALUES (%s, %s, NULL, %s, %s, %s, 'active', %s, '{}', %s,
                           'local_pi', 'pending_sync', UTC_TIMESTAMP(), 'installer')
                   ON DUPLICATE KEY UPDATE
                       gateway_id = VALUES(gateway_id),
                       cloud_device_id = NULL,
                       device_type = VALUES(device_type),
                       source_kind = VALUES(source_kind),
                       label = VALUES(label),
                       status = 'active',
                       capacity_kg = VALUES(capacity_kg),
                       approval_origin = 'local_pi',
                       cloud_sync_state = 'pending_sync',
                       local_approved_at = UTC_TIMESTAMP(),
                       local_approved_by = 'installer',
                       updated_at = CURRENT_TIMESTAMP""",
                (
                    source_id,
                    gw_id,
                    parsed["device_type"],
                    parsed["source_kind"],
                    parsed["label"],
                    parsed["capacity_kg"],
                    int(state.get("config_revision") or 1),
                ),
            )
            cursor.execute(
                """UPDATE device_discoveries
                   SET decision='approved'
                   WHERE gateway_id=%s AND source_id=%s""",
                (gw_id, source_id),
            )
        conn.commit()
        return jsonify({
            "message": f"Re-commissioned {parsed['label']}.",
            "device": {"source_id": source_id, **parsed, "status": "active", "cloud_sync_state": "pending_sync"},
        })
    finally:
        conn.close()


def _utc_iso(value: Any) -> Optional[str]:
    if not isinstance(value, datetime):
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def _finite_number(value: Any) -> Optional[float]:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _observation(row: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not row:
        return None
    payload = safe_parse_payload(row.get("data_payload"))
    quality = safe_parse_payload(row.get("quality_metadata"))
    if not isinstance(payload, dict) or not isinstance(quality, dict):
        payload, quality = {}, {}
    receipt = row.get("gateway_receipt_at")
    source = row.get("recorded_at")
    trusted_source_time = row.get("source_time_quality") in ("device_reported", "assumed_utc")
    sample_time = min(source, receipt) if trusted_source_time and source and receipt and source <= receipt + timedelta(seconds=60) else receipt
    if sample_time is None:
        sample_time = source
    age = max(0, (datetime.now(timezone.utc).replace(tzinfo=None) - sample_time).total_seconds()) if sample_time else None
    freshness = "unknown" if age is None else "offline" if age > 60 else "stale" if age > 15 else "fresh"
    values = {key: _finite_number(payload.get(key)) for key in (
        "lpg_weight_kg", "gross_weight_kg", "lpg_percent", "mq6_raw_adc", "voltage", "estimated_ppm",
        "temperature", "humidity", "remaining_seconds", "price", "duration_seconds",
        "target_temperature_c", "water_level", "spin_rpm",
    )}
    for field, flag in (("lpg_weight_kg", "weight_valid"), ("gross_weight_kg", "weight_valid"),
                        ("temperature", "temperature_valid"), ("humidity", "humidity_valid")):
        if quality.get(flag) is False:
            values[field] = None
    if quality.get("weight_valid") is False:
        values["lpg_percent"] = None
    if values["lpg_percent"] is not None and not 0 <= values["lpg_percent"] <= 100:
        values["lpg_percent"] = None
    if values["humidity"] is not None and not 0 <= values["humidity"] <= 100:
        values["humidity"] = None
    state = payload.get("state") if quality.get("state_valid") is not False else None
    return {
        "record_id": row.get("record_id"),
        "source_id": row.get("source_id"),
        "sample_at": _utc_iso(sample_time),
        "received_at": _utc_iso(receipt),
        "source_time_quality": row.get("source_time_quality") or "unknown",
        "freshness": freshness,
        "source_kind": row.get("source_kind") or "unknown",
        "sync_state": "local_only" if row.get("quarantine_reason") == "pre_pairing_local" or row.get("is_synced") == -2
                      else "quarantined" if row.get("quarantine_reason") or row.get("is_synced") == -1
                      else "synced" if row.get("is_synced") == 1 else "pending",
        "quarantine_reason": row.get("quarantine_reason"),
        "quality": quality,
        "values": values,
        "state": state.upper() if isinstance(state, str) and state.upper() in ("IDLE", "RUNNING", "PAUSED", "ERROR") else "UNKNOWN",
        "phase": payload.get("phase") if isinstance(payload.get("phase"), str) else None,
        "fault_code": payload.get("fault_code") if isinstance(payload.get("fault_code"), str) else None,
        "maintenance_mode": bool(payload.get("maintenance_mode") or quality.get("maintenance_mode")),
        "settings": payload.get("settings") if isinstance(payload.get("settings"), dict) else None,
        "programs": payload.get("programs") if isinstance(payload.get("programs"), dict) else None,
    }


def _machine_presence_observation(row: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not row:
        return None
    receipt = row["last_seen_at"]
    synthetic = {"record_id": None, "source_id": row["source_id"],
                 "recorded_at": receipt, "gateway_receipt_at": receipt,
                 "source_time_quality": "gateway_receipt_only", "source_kind": "simulated",
                 "quality_metadata": '{"simulation":true,"state_valid":true}',
                 "data_payload": row["state_payload"], "is_synced": 0}
    result = _observation(synthetic)
    age = max(0, (datetime.now(timezone.utc).replace(tzinfo=None) - receipt).total_seconds())
    result["freshness"] = "offline" if age > 90 else "stale" if age > 45 else "fresh"
    result["sync_state"] = "local"
    if result["freshness"] != "fresh":
        result["state"] = "UNKNOWN"
    return result


def _load_gateway_alert_settings(conn, gateway_id: str) -> Dict[str, Any]:
    """Load branch/gateway-wide LPG alert thresholds from gateway_configuration."""
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """SELECT lpg_gas_warn_ppm, lpg_gas_crit_ppm, lpg_low_warn_kg, lpg_low_crit_kg
                   FROM gateway_configuration WHERE gateway_id=%s""",
                (gateway_id,),
            )
            row = cursor.fetchone()
            if isinstance(row, dict) and "lpg_gas_warn_ppm" in row:
                return lpg_interpreter.normalize_alert_settings(row)
    except Exception as error:
        logger.debug("Optional gateway alert settings lookup skipped (%s)", type(error).__name__)
    return lpg_interpreter.normalize_alert_settings(None)


def _load_lpg_node_extras(conn, gateway_id: str) -> tuple[Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """Load per-node MQ-6/tank config and active local maintenance sessions."""
    configs: Dict[str, Dict[str, Any]] = {}
    sessions: Dict[str, Dict[str, Any]] = {}
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """SELECT source_id, mq6_vcc_v, mq6_rl_kohm, mq6_divider_ratio, mq6_ro_kohm,
                          mq6_baseline_v, gas_warn_ppm, gas_crit_ppm, cylinder_tare_kg,
                          rated_capacity_kg, stability_tolerance_kg
                   FROM lpg_node_config WHERE gateway_id=%s""",
                (gateway_id,),
            )
            for row in cursor.fetchall():
                if isinstance(row, dict) and "mq6_vcc_v" in row and "source_id" in row:
                    configs[row["source_id"]] = row
            cursor.execute(
                """SELECT session_id, source_id, started_by, service_note, started_at
                   FROM lpg_maintenance_sessions
                   WHERE gateway_id=%s AND status='active'
                   ORDER BY started_at DESC""",
                (gateway_id,),
            )
            for row in cursor.fetchall():
                if isinstance(row, dict) and "session_id" in row and "source_id" in row:
                    sessions.setdefault(row["source_id"], row)
    except Exception as error:
        logger.debug("Optional LPG extras lookup skipped (%s)", type(error).__name__)
    return configs, sessions


def _serialize_maintenance_session(row: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not row:
        return None
    return {
        "session_id": row["session_id"],
        "started_by": row.get("started_by") or "Local staff",
        "service_note": row.get("service_note") or "",
        "started_at": _utc_iso(row.get("started_at")),
    }


def _load_machine_extras(conn, gateway_id: str) -> tuple[Dict[str, int], Dict[str, List[Dict[str, Any]]]]:
    """Load per-machine active local incident counts and recent command history read-only."""
    incidents: Dict[str, int] = {}
    commands: Dict[str, List[Dict[str, Any]]] = {}
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """SELECT source_id, active_episode_id
                   FROM edge_condition_states
                   WHERE gateway_id=%s AND active_episode_id IS NOT NULL""",
                (gateway_id,),
            )
            for row in cursor.fetchall():
                if isinstance(row, dict) and row.get("active_episode_id") and "source_id" in row:
                    src = row["source_id"]
                    incidents[src] = incidents.get(src, 0) + 1
            cursor.execute(
                """SELECT command_id, source_id, action, status, reason, issued_at
                   FROM machine_commands
                   WHERE gateway_id=%s
                   ORDER BY issued_at DESC, command_id DESC
                   LIMIT 250""",
                (gateway_id,),
            )
            for row in cursor.fetchall():
                if isinstance(row, dict) and "command_id" in row and "source_id" in row:
                    src = row["source_id"]
                    bucket = commands.setdefault(src, [])
                    if len(bucket) < 50:
                        bucket.append({
                            "command_id": row["command_id"],
                            "action": row.get("action") or "",
                            "status": row.get("status") or "unknown",
                            "reason": row.get("reason"),
                            "issued_at": _utc_iso(row.get("issued_at")),
                        })
    except Exception as error:
        logger.debug("Optional machine extras lookup skipped (%s)", type(error).__name__)
    return incidents, commands


def _dashboard_snapshot() -> Dict[str, Any]:
    conn = get_db_connection()
    try:
        gateway = _local_gateway_binding(conn)
        result: Dict[str, Any] = {
            "gateway": {"status": gateway["status"], "branch_id": gateway.get("branch_id")},
            "checked_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "devices": [], "discoveries": [], "sync": None,
        }
        if not gateway.get("gateway_id"):
            return result
        gateway_id = gateway["gateway_id"]
        gateway_alert_settings = _load_gateway_alert_settings(conn, gateway_id)
        result["alert_settings"] = gateway_alert_settings
        lpg_configs, lpg_maint_sessions = _load_lpg_node_extras(conn, gateway_id)
        machine_incidents, machine_commands = _load_machine_extras(conn, gateway_id)
        with conn.cursor() as cursor:
            try:
                cursor.execute(
                    """SELECT source_id, device_type, source_kind, label, capacity_kg, status,
                              cloud_device_id, approval_origin, cloud_sync_state
                       FROM device_registry WHERE gateway_id=%s AND status IN ('active', 'maintenance')
                       ORDER BY device_type, label, source_id""",
                    (gateway_id,),
                )
            except Exception as err:
                if getattr(err, "args", [None])[0] != 1054:
                    raise
                cursor.execute(
                    """SELECT source_id, device_type, source_kind, label, capacity_kg, status
                       FROM device_registry WHERE gateway_id=%s AND status IN ('active', 'maintenance')
                       ORDER BY device_type, label, source_id""",
                    (gateway_id,),
                )
            devices = cursor.fetchall()
            for device in devices:
                if device["device_type"] in ("washer", "dryer", "washer_dryer"):
                    cursor.execute("""SELECT source_id,state_payload,last_seen_at FROM machine_presence
                        WHERE gateway_id=%s AND source_id=%s""", (gateway_id, device["source_id"]))
                    presence = cursor.fetchone()
                else:
                    presence = None
                lpg_presence_row = None
                if device["device_type"] == "lpg_edge_node":
                    try:
                        cursor.execute(
                            """SELECT boot_id, sequence, source_kind, source_time_quality,
                                      recorded_at, gateway_receipt_at, quality_metadata,
                                      data_payload, last_history_saved_at
                               FROM lpg_presence
                               WHERE gateway_id=%s AND source_id=%s""",
                            (gateway_id, device["source_id"]),
                        )
                        cand = cursor.fetchone()
                        if isinstance(cand, dict) and cand.get("gateway_receipt_at") is not None and "data_payload" in cand:
                            lpg_presence_row = cand
                    except Exception:
                        lpg_presence_row = None

                if device["device_type"] in ("washer", "dryer", "washer_dryer") and device["source_kind"] == "simulated":
                    observation = _machine_presence_observation(presence)
                elif lpg_presence_row is not None:
                    observation = _observation({
                        "record_id": f"presence:{lpg_presence_row.get('boot_id')}:{lpg_presence_row.get('sequence')}",
                        "source_id": device["source_id"],
                        "recorded_at": lpg_presence_row.get("recorded_at"),
                        "gateway_receipt_at": lpg_presence_row.get("gateway_receipt_at"),
                        "source_time_quality": lpg_presence_row.get("source_time_quality"),
                        "source_kind": lpg_presence_row.get("source_kind") or device["source_kind"],
                        "quality_metadata": lpg_presence_row.get("quality_metadata"),
                        "data_payload": lpg_presence_row.get("data_payload"),
                        "is_synced": 1 if lpg_presence_row.get("last_history_saved_at") else 0,
                    })
                else:
                    cursor.execute(
                        """SELECT record_id, recorded_at, gateway_receipt_at, source_time_quality,
                                  source_kind, quality_metadata, data_payload, is_synced, quarantine_reason
                           FROM sensor_telemetry
                           WHERE gateway_id=%s AND source_id=%s
                             AND (quarantine_reason IS NULL OR quarantine_reason='pre_pairing_local')
                           ORDER BY CASE
                               WHEN source_time_quality IN ('device_reported', 'assumed_utc')
                                    AND recorded_at <= gateway_receipt_at + INTERVAL 60 SECOND
                               THEN LEAST(recorded_at, gateway_receipt_at) ELSE gateway_receipt_at END DESC, id DESC LIMIT 1""",
                        (gateway_id, device["source_id"]),
                    )
                    row = cursor.fetchone()
                    observation = _observation(row)
                active_session = lpg_maint_sessions.get(device["source_id"])
                is_maint = (
                    bool(active_session)
                    or str(device.get("status") or "active").strip().lower() == "maintenance"
                    or bool(observation and observation.get("freshness") in ("fresh", "stale") and observation.get("maintenance_mode"))
                )
                node_cfg = lpg_interpreter.normalize_node_config(
                    lpg_configs.get(device["source_id"]),
                    alert_settings=gateway_alert_settings,
                )
                gas_interpretation = None
                lpg_cfg_summary = None
                if device["device_type"] == "lpg_edge_node":
                    obs_values = (observation or {}).get("values") or {}
                    gas_interpretation = lpg_interpreter.estimate_mq6_telemetry(
                        obs_values.get("voltage"),
                        node_cfg,
                    )
                    if observation is not None and isinstance(observation.get("values"), dict):
                        observation["values"]["estimated_ppm"] = gas_interpretation["estimated_ppm"]
                        if (
                            not is_maint
                            and node_cfg.get("cylinder_tare_kg") is not None
                            and node_cfg.get("rated_capacity_kg")
                            and obs_values.get("gross_weight_kg") is not None
                        ):
                            recomputed = lpg_interpreter.recompute_fuel_metrics(
                                obs_values.get("gross_weight_kg"),
                                node_cfg["cylinder_tare_kg"],
                                node_cfg["rated_capacity_kg"],
                            )
                            if recomputed is not None:
                                observation["values"]["lpg_weight_kg"], observation["values"]["lpg_percent"] = recomputed
                    lpg_cfg_summary = {
                        "mq6_ro_kohm": node_cfg.get("mq6_ro_kohm"),
                        "mq6_baseline_v": node_cfg.get("mq6_baseline_v"),
                        "mq6_rl_kohm": node_cfg.get("mq6_rl_kohm"),
                        "mq6_divider_ratio": node_cfg.get("mq6_divider_ratio"),
                        "mq6_vcc_v": node_cfg.get("mq6_vcc_v"),
                        "gas_warn_ppm": node_cfg.get("gas_warn_ppm"),
                        "gas_crit_ppm": node_cfg.get("gas_crit_ppm"),
                        "low_lpg_warn_kg": node_cfg.get("low_lpg_warn_kg"),
                        "low_lpg_crit_kg": node_cfg.get("low_lpg_crit_kg"),
                        "cylinder_tare_kg": node_cfg.get("cylinder_tare_kg"),
                        "rated_capacity_kg": node_cfg.get("rated_capacity_kg") or _finite_number(device.get("capacity_kg")),
                        "stability_tolerance_kg": node_cfg.get("stability_tolerance_kg"),
                    }
                result["devices"].append({
                    "source_id": device["source_id"],
                    "type": device["device_type"],
                    "source_kind": device["source_kind"],
                    "label": device["label"],
                    "capacity_kg": _finite_number(device.get("capacity_kg")),
                    "status": str(device.get("status") or "active").strip().lower(),
                    "cloud_sync_state": device.get("cloud_sync_state") or ("synced" if device.get("cloud_device_id") else "pending_sync"),
                    "maintenance_mode": is_maint,
                    "weight_evaluation_paused": device["device_type"] == "lpg_edge_node" and is_maint,
                    "maintenance_session": _serialize_maintenance_session(active_session),
                    "gas_interpretation": gas_interpretation,
                    "lpg_config": lpg_cfg_summary,
                    "active_incidents_count": machine_incidents.get(device["source_id"], 0),
                    "recent_commands": machine_commands.get(device["source_id"], []),
                    "observation": observation,
                })
            try:
                cursor.execute(
                    """SELECT d.candidate_id, d.source_id, d.proposed_type, d.evidence_quality,
                              d.first_seen_at, d.last_seen_at, d.is_synced, d.rejection_reason
                       FROM device_discoveries d
                       LEFT JOIN device_registry r ON r.gateway_id=d.gateway_id
                         AND r.source_id=d.source_id AND r.status IN ('active', 'maintenance', 'retired')
                       WHERE d.gateway_id=%s AND r.source_id IS NULL
                         AND (d.decision IS NULL OR d.decision='pending')
                       ORDER BY d.last_seen_at DESC, d.source_id""",
                    (gateway_id,),
                )
            except Exception as err:
                if getattr(err, "args", [None])[0] != 1054:
                    raise
                cursor.execute(
                    """SELECT d.candidate_id, d.source_id, d.proposed_type, d.evidence_quality,
                              d.first_seen_at, d.last_seen_at, d.is_synced, d.rejection_reason
                       FROM device_discoveries d
                       LEFT JOIN device_registry r ON r.gateway_id=d.gateway_id
                         AND r.source_id=d.source_id AND r.status IN ('active', 'maintenance')
                       WHERE d.gateway_id=%s AND r.source_id IS NULL
                       ORDER BY d.last_seen_at DESC, d.source_id""",
                    (gateway_id,),
                )
            result["discoveries"] = [
                {
                    "candidate_id": row.get("candidate_id"),
                    "source_id": row["source_id"],
                    "suggested_type": row["proposed_type"],
                    "evidence_quality": safe_parse_payload(row.get("evidence_quality"))
                    if isinstance(safe_parse_payload(row.get("evidence_quality")), dict)
                    else {},
                    "first_seen_at": _utc_iso(row["first_seen_at"]),
                    "last_seen_at": _utc_iso(row["last_seen_at"]),
                    "cloud_delivery": "rejected" if row.get("rejection_reason") else
                                      "received" if row.get("is_synced") == 1 else "pending",
                }
                for row in cursor.fetchall()
            ]
            cursor.execute(
                """SELECT
                    SUM(CASE WHEN is_synced=1 AND quarantine_reason IS NULL THEN 1 ELSE 0 END) AS synced,
                    SUM(CASE WHEN is_synced=0 AND quarantine_reason IS NULL THEN 1 ELSE 0 END) AS pending,
                    SUM(CASE WHEN is_synced=-1 OR (quarantine_reason IS NOT NULL AND quarantine_reason <> 'pre_pairing_local') THEN 1 ELSE 0 END) AS quarantined
                   FROM sensor_telemetry WHERE gateway_id=%s""",
                (gateway_id,),
            )
            counts = cursor.fetchone() or {}
            result["sync"] = {key: int(counts.get(key) or 0) for key in ("synced", "pending", "quarantined")}
        return result
    finally:
        conn.close()


def _dashboard_response(kind: str):
    try:
        snapshot = _dashboard_snapshot()
    except Exception as error:
        logger.warning("Local dashboard data unavailable (%s)", type(error).__name__)
        return jsonify({"error": "Local dashboard data unavailable"}), 503
    machines = [d for d in snapshot["devices"] if d["type"] in ("washer", "dryer", "washer_dryer")]
    safety = [d for d in snapshot["devices"] if d["type"] == "lpg_edge_node"]
    common = {"gateway": snapshot["gateway"], "checked_at": snapshot["checked_at"],
              "local_controls_enabled": LOCAL_CONTROLS_ENABLED}
    if kind == "overview":
        return jsonify({**common, "device_counts": {"machines": len(machines), "safety_nodes": len(safety)},
                        "freshness_counts": {state: sum(d["observation"] is not None and d["observation"]["freshness"] == state
                                                          for d in snapshot["devices"])
                                             for state in ("fresh", "stale", "offline")},
                        "unknown_devices": sum(d["observation"] is None for d in snapshot["devices"]),
                        "sync": snapshot["sync"], "safety_nodes": safety,
                        "discoveries": snapshot["discoveries"]})
    return jsonify({**common, "devices": machines if kind == "machines" else safety})


@app.route("/api/dashboard/overview")
@_staff_auth_required
def dashboard_overview():
    return _dashboard_response("overview")


def _analytics_time_buckets(period: str, now_utc: Optional[datetime] = None) -> tuple[str, datetime, list[Dict[str, str]], ZoneInfo]:
    """Return (granularity, utc_cutoff_naive, ordered_buckets, local_zone) for day|week|month."""
    zone = ZoneInfo("Asia/Kuala_Lumpur")
    current_utc = now_utc or datetime.now(timezone.utc)
    if current_utc.tzinfo is None:
        current_utc = current_utc.replace(tzinfo=timezone.utc)
    now_local = current_utc.astimezone(zone)
    today = now_local.date()

    if period == "day":
        first_local = datetime.combine(today, datetime.min.time(), zone)
        buckets = [
            {"bucket": f"{today.isoformat()}T{hour:02d}:00", "label": f"{hour:02d}:00"}
            for hour in range(now_local.hour + 1)
        ]
        granularity = "hour"
    else:
        days = 7 if period == "week" else 30
        first_day = today - timedelta(days=days - 1)
        first_local = datetime.combine(first_day, datetime.min.time(), zone)
        buckets = []
        for offset in range(days):
            day = first_day + timedelta(days=offset)
            buckets.append({"bucket": day.isoformat(), "label": day.strftime("%d %b")})
        granularity = "day"

    cutoff_utc = first_local.astimezone(timezone.utc).replace(tzinfo=None)
    return granularity, cutoff_utc, buckets, zone


def _bucket_key_for_utc(dt: Any, granularity: str, zone: ZoneInfo) -> Optional[str]:
    if not isinstance(dt, datetime):
        return None
    aware = dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt
    local_dt = aware.astimezone(zone)
    if granularity == "hour":
        return f"{local_dt.date().isoformat()}T{local_dt.hour:02d}:00"
    return local_dt.date().isoformat()


def _resolve_program_labels(machines: list[Dict[str, Any]], program_ids: set[str]) -> list[Dict[str, str]]:
    """Build deterministic [{program_id, label}] using saved device program catalogs before fallback formatting."""
    catalog_names: Dict[str, str] = {}
    for machine in machines:
        state = safe_parse_payload(machine.get("state_payload"))
        programs = state.get("programs") if isinstance(state, dict) else None
        if not isinstance(programs, dict):
            continue
        for pid, entry in programs.items():
            if isinstance(pid, str) and isinstance(entry, dict) and isinstance(entry.get("name"), str) and entry["name"].strip():
                catalog_names.setdefault(pid, entry["name"].strip())

    def sort_key(pid: str) -> tuple[int, str]:
        return (0 if pid == "quick" else 1 if pid == "standard" else 2, catalog_names.get(pid) or _format_program_label(pid) or pid)

    resolved: list[Dict[str, str]] = []
    for pid in sorted(program_ids, key=sort_key):
        label = catalog_names.get(pid) or _format_program_label(pid) or pid
        resolved.append({"program_id": pid, "label": label})
    return resolved


def _aggregate_overview_analytics(
    period: str,
    machines: list[Dict[str, Any]],
    cycle_rows: list[Dict[str, Any]],
    daily_runtime_rows: list[Dict[str, Any]],
    now_utc: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Pure aggregation for cumulative machine KPIs, revenue curve, and deferred complaints."""
    granularity, _cutoff, buckets, zone = _analytics_time_buckets(period, now_utc=now_utc)
    first_day_str = buckets[0]["bucket"][:10] if buckets else ""

    machine_stats: Dict[str, Dict[str, Any]] = {
        m["source_id"]: {
            "source_id": m["source_id"],
            "label": m.get("label") or m["source_id"],
            "device_type": m.get("device_type") or "washer",
            "completed_cycles": 0,
            "running_seconds": 0,
            "estimated_revenue_myr": Decimal("0.00"),
            "cycles_by_program": {},
        }
        for m in machines
    }
    allocations: Dict[str, list[Dict[str, Any]]] = {}
    for entry in daily_runtime_rows:
        allocations.setdefault(entry["cycle_id"], []).append(entry)

    observed_program_ids: set[str] = set()
    revenue_by_bucket: Dict[str, Decimal] = {entry["bucket"]: Decimal("0.00") for entry in buckets}
    for row in cycle_rows:
        source_id = row.get("source_id")
        if source_id not in machine_stats:
            continue
        target = machine_stats[source_id]
        bucket_key = _bucket_key_for_utc(row.get("finished_at"), granularity, zone)
        if row.get("outcome") == "completed":
            price = row.get("price_myr") if isinstance(row.get("price_myr"), Decimal) else Decimal(str(row.get("price_myr") or "0.00"))
            raw_pid = row.get("program_id")
            pid = raw_pid.strip() if isinstance(raw_pid, str) and raw_pid.strip() else "unspecified"
            observed_program_ids.add(pid)
            target["cycles_by_program"][pid] = target["cycles_by_program"].get(pid, 0) + 1
            target["completed_cycles"] += 1
            target["estimated_revenue_myr"] += price
            if bucket_key in revenue_by_bucket:
                revenue_by_bucket[bucket_key] += price

        cycle_allocs = allocations.get(row.get("cycle_id"))
        if cycle_allocs:
            for alloc in cycle_allocs:
                if str(alloc["local_date"]) >= first_day_str:
                    target["running_seconds"] += int(alloc.get("running_seconds") or 0)
        else:
            target["running_seconds"] += int(row.get("running_seconds") or 0)

    running_total = Decimal("0.00")
    revenue_series = []
    for entry in buckets:
        period_rev = revenue_by_bucket[entry["bucket"]]
        running_total += period_rev
        revenue_series.append({
            "bucket": entry["bucket"],
            "label": entry["label"],
            "period_revenue_myr": str(period_rev.quantize(Decimal("0.01"))),
            "cumulative_revenue_myr": str(running_total.quantize(Decimal("0.01"))),
        })

    programs_catalog = _resolve_program_labels(machines, observed_program_ids)

    machine_list = [
        {
            "source_id": item["source_id"],
            "label": item["label"],
            "device_type": item["device_type"],
            "completed_cycles": item["completed_cycles"],
            "running_minutes": round(item["running_seconds"] / 60.0, 1),
            "estimated_revenue_myr": str(item["estimated_revenue_myr"].quantize(Decimal("0.01"))),
            "cycles_by_program": dict(item["cycles_by_program"]),
        }
        for item in machine_stats.values()
    ]
    total_cycles = sum(m["completed_cycles"] for m in machine_list)
    total_running_min = round(sum(item["running_seconds"] for item in machine_stats.values()) / 60.0, 1)
    total_revenue = sum((item["estimated_revenue_myr"] for item in machine_stats.values()), Decimal("0.00"))

    return {
        "period": period,
        "granularity": granularity,
        "timezone": "Asia/Kuala_Lumpur",
        "summary": {
            "completed_cycles": total_cycles,
            "running_minutes": total_running_min,
            "estimated_revenue_myr": str(total_revenue.quantize(Decimal("0.01"))),
        },
        "programs": programs_catalog,
        "machines": machine_list,
        "revenue_series": revenue_series,
        "complaints": {
            "implemented": False,
            "source": "deferred_customer_app",
            "total": None,
            "series": [],
        },
    }


@app.route("/api/dashboard/overview/analytics")
@_staff_auth_required
def dashboard_overview_analytics():
    period = request.args.get("period", "day")
    if period not in ("day", "week", "month"):
        return jsonify({"error": "Invalid period"}), 400
    now_utc = datetime.now(timezone.utc)
    _granularity, cutoff_utc, _buckets, _zone = _analytics_time_buckets(period, now_utc=now_utc)
    try:
        conn = get_db_connection()
        try:
            binding = _local_gateway_binding(conn)
            if not binding.get("gateway_id"):
                return jsonify({"error": "Gateway is not initialized"}), 409
            gateway_id = binding["gateway_id"]
            with conn.cursor() as cursor:
                cursor.execute(
                    """SELECT r.source_id, r.device_type, r.source_kind, r.label, p.state_payload
                       FROM device_registry r
                       LEFT JOIN machine_presence p
                         ON p.gateway_id=r.gateway_id AND p.source_id=r.source_id
                       WHERE r.gateway_id=%s AND r.status IN ('active', 'maintenance')
                       ORDER BY r.device_type, r.label, r.source_id""",
                    (gateway_id,),
                )
                devices = cursor.fetchall()
                machines = [d for d in devices if d.get("device_type") in ("washer", "dryer", "washer_dryer")]

                cycle_rows = []
                daily_rows = []
                if machines:
                    machine_ids = [m["source_id"] for m in machines]
                    placeholders = ", ".join(["%s"] * len(machine_ids))
                    cursor.execute(
                        f"""SELECT cycle_id, source_id, program_id, price_myr, running_seconds, outcome, finished_at
                            FROM machine_cycles
                            WHERE gateway_id=%s AND source_id IN ({placeholders}) AND finished_at>=%s
                            ORDER BY finished_at ASC, cycle_id ASC""",
                        (gateway_id, *machine_ids, cutoff_utc),
                    )
                    cycle_rows = cursor.fetchall()
                    cursor.execute(
                        f"""SELECT d.cycle_id, d.local_date, d.running_seconds
                            FROM machine_cycle_daily_runtime d
                            JOIN machine_cycles c ON c.gateway_id=d.gateway_id AND c.cycle_id=d.cycle_id
                            WHERE d.gateway_id=%s AND c.source_id IN ({placeholders}) AND c.finished_at>=%s""",
                        (gateway_id, *machine_ids, cutoff_utc),
                    )
                    daily_rows = cursor.fetchall()

            payload = _aggregate_overview_analytics(
                period=period,
                machines=machines,
                cycle_rows=cycle_rows,
                daily_runtime_rows=daily_rows,
                now_utc=now_utc,
            )
            payload["gateway"] = {"status": binding["status"], "branch_id": binding.get("branch_id")}
            payload["checked_at"] = now_utc.isoformat().replace("+00:00", "Z")
            return jsonify(payload)
        finally:
            conn.close()
    except Exception as error:
        logger.warning("Overview analytics unavailable (%s)", type(error).__name__)
        return jsonify({"error": "Overview analytics unavailable"}), 503


@app.route("/api/dashboard/machines")
@_staff_auth_required
def dashboard_machines():
    return _dashboard_response("machines")


@app.route("/api/dashboard/machines/<source_id>/statistics")
@_staff_auth_required
def machine_statistics(source_id):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", source_id):
        return jsonify({"error": "Invalid machine identity"}), 400
    period = request.args.get("period", "day")
    if period not in ("day", "week", "month", "all"):
        return jsonify({"error": "Invalid period"}), 400
    if "dataset" in request.args:
        return jsonify({"error": "Dataset selection is no longer supported"}), 400
    zone = ZoneInfo("Asia/Kuala_Lumpur")
    today = datetime.now(zone).date()
    if period == "all":
        first_day = date(1970, 1, 1)
        cutoff = datetime(1970, 1, 1)
    else:
        first_day = today - timedelta(days={"day": 1, "week": 7, "month": 30}[period] - 1)
        cutoff = datetime.combine(first_day, datetime.min.time(), zone).astimezone(timezone.utc).replace(tzinfo=None)
    try:
        conn = get_db_connection()
        try:
            binding = _local_gateway_binding(conn)
            if not binding.get("gateway_id"):
                return jsonify({"error": "Gateway is not initialized"}), 409
            with conn.cursor() as cursor:
                cursor.execute("""SELECT source_id FROM device_registry WHERE gateway_id=%s AND source_id=%s
                    AND status IN ('active', 'maintenance') AND source_kind='simulated'
                    AND device_type IN ('washer','dryer','washer_dryer')""",
                    (binding["gateway_id"], source_id))
                if not cursor.fetchone():
                    return jsonify({"error": "Machine not found"}), 404
                cursor.execute("""SELECT cycle_id,program_id,price_myr,target_seconds,running_seconds,
                    outcome,started_at,finished_at FROM machine_cycles
                    WHERE gateway_id=%s AND source_id=%s AND finished_at>=%s
                    ORDER BY finished_at DESC, cycle_id DESC""",
                    (binding["gateway_id"], source_id, cutoff))
                rows = cursor.fetchall()
                cursor.execute("""SELECT d.cycle_id,d.local_date,d.running_seconds FROM machine_cycle_daily_runtime d
                    JOIN machine_cycles c ON c.gateway_id=d.gateway_id AND c.cycle_id=d.cycle_id
                    WHERE d.gateway_id=%s AND c.source_id=%s AND c.finished_at>=%s""",
                    (binding["gateway_id"], source_id, cutoff))
                daily_rows = cursor.fetchall()
            completed = [row for row in rows if row["outcome"] == "completed"]
            buckets = {}
            allocations = {}
            for entry in daily_rows:
                allocations.setdefault(entry["cycle_id"], []).append(entry)
            for row in rows:
                key = row["finished_at"].replace(tzinfo=timezone.utc).astimezone(zone).date().isoformat()
                if key < first_day.isoformat():
                    continue
                bucket = buckets.setdefault(key, {"timestamp": key, "cycles": 0,
                    "stopped": 0, "running_seconds": 0, "revenue_myr": Decimal("0.00")})
                if row["outcome"] == "completed":
                    bucket["cycles"] += 1
                    bucket["revenue_myr"] += row["price_myr"]
                if row["outcome"] == "stopped":
                    bucket["stopped"] += 1
                # Pre-migration records have no allocation; retain their original total on the end day.
                for entry in allocations.get(row["cycle_id"], [{"local_date": key, "running_seconds": row["running_seconds"]}]):
                    day = str(entry["local_date"])
                    if day >= first_day.isoformat():
                        buckets.setdefault(day, {"timestamp": day, "cycles": 0,
                            "stopped": 0, "running_seconds": 0, "revenue_myr": Decimal("0.00")})["running_seconds"] += entry["running_seconds"]
            return jsonify({"source_id": source_id, "period": period, "source_kind": "simulated",
                "timezone": "Asia/Kuala_Lumpur", "coverage": "recorded_cycles_since_enablement", "summary": {
                    "completed_cycles": len(completed),
                    "running_seconds": sum(bucket["running_seconds"] for bucket in buckets.values()),
                    "estimated_revenue_myr": str(sum((row["price_myr"] for row in completed), Decimal("0.00"))),
                    "stopped": sum(row["outcome"] == "stopped" for row in rows),
                    "faulted": sum(row["outcome"] == "faulted" for row in rows),
                    "interrupted": sum(row["outcome"] == "interrupted" for row in rows)},
                "series": [{**bucket, "revenue_myr": str(bucket["revenue_myr"])}
                           for _, bucket in sorted(buckets.items())],
                "events": [{"cycle_id": row["cycle_id"], "program_id": row["program_id"],
                    "outcome": row["outcome"], "running_seconds": row["running_seconds"],
                    "price_myr": str(row["price_myr"]),
                    "local_date": row["finished_at"].replace(tzinfo=timezone.utc).astimezone(zone).date().isoformat(),
                    "finished_at": _utc_iso(row["finished_at"])} for row in reversed(rows)]})
        finally:
            conn.close()
    except Exception as error:
        logger.warning("Machine statistics unavailable (%s)", type(error).__name__)
        return jsonify({"error": "Machine statistics unavailable"}), 503


@app.route("/api/dashboard/machines/<source_id>/commands", methods=["GET", "POST"])
@_staff_auth_required
def local_machine_commands(source_id):
    return _retired_local_action("Machine controls, program edits, and fault clearing are managed exclusively in the SpinSense web app.")


@app.route("/api/dashboard/lpg-safety")
@_staff_auth_required
def dashboard_safety():
    return _dashboard_response("safety")


@app.route("/api/dashboard/lpg/<source_id>/maintenance-status", methods=["GET"])
@_staff_auth_required
def lpg_maintenance_status(source_id):
    return _retired_local_action("LPG maintenance, tare weight, and tank swaps are managed exclusively in the SpinSense web app.")


@app.route("/api/dashboard/lpg/<source_id>/maintenance/start", methods=["POST"])
@_staff_auth_required
def lpg_maintenance_start(source_id):
    return _retired_local_action("LPG maintenance, tare weight, and tank swaps are managed exclusively in the SpinSense web app.")


@app.route("/api/dashboard/lpg/<source_id>/maintenance/complete", methods=["POST"])
@_staff_auth_required
def lpg_maintenance_complete(source_id):
    return _retired_local_action("LPG maintenance, tare weight, and tank swaps are managed exclusively in the SpinSense web app.")


@app.route("/api/dashboard/lpg/<source_id>/gas-baseline", methods=["POST"])
@_staff_auth_required
def lpg_gas_baseline(source_id):
    return _retired_local_action("MQ-6 clean-air baseline calibration is managed exclusively in the SpinSense web app.")


def _format_program_label(program_id: Any) -> Optional[str]:
    if not isinstance(program_id, str) or not program_id.strip():
        return None
    normalized = program_id.strip().lower()
    if normalized == "quick":
        return "Quick"
    if normalized == "standard":
        return "Standard"
    return normalized.replace("_", " ").title()


def _recent_machine_cycles(gateway_id: str, limit: int = 30) -> list[Dict[str, Any]]:
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """SELECT cycle_id, source_id, program_id, price_myr, target_seconds,
                          running_seconds, outcome, started_at, finished_at
                   FROM machine_cycles
                   WHERE gateway_id=%s
                   ORDER BY finished_at DESC, started_at DESC
                   LIMIT %s""",
                (gateway_id, limit),
            )
            return list(cursor.fetchall())
    finally:
        conn.close()


def _notification_device_summary(device: Dict[str, Any]) -> Dict[str, Any]:
    obs = device.get("observation")
    fresh = bool(obs and obs.get("freshness") == "fresh")
    quality = (obs or {}).get("quality") or {}
    values = (obs or {}).get("values") or {}
    settings = (obs or {}).get("settings") or {}
    gas_info = device.get("gas_interpretation") or {}
    ppm_calibrated = bool(gas_info.get("ppm_calibrated"))
    return {
        "source_id": device["source_id"],
        "label": device.get("label") or device["source_id"],
        "type": device["type"],
        "status": device.get("status") or "active",
        "maintenance_mode": bool(device.get("maintenance_mode")),
        "freshness": obs.get("freshness") if obs else "unknown",
        "state": obs.get("state") if fresh else "UNKNOWN",
        "fault_code": obs.get("fault_code") if fresh else None,
        "program_id": settings.get("program_id") if fresh and isinstance(settings, dict) else None,
        "weight_valid": bool(quality.get("weight_valid") is not False) if fresh else True,
        "scale_fault": bool(fresh and (quality.get("weight_valid") is False or quality.get("scale_fault") is True)),
        "scale_fault_reason": quality.get("scale_fault_reason") if fresh else None,
        "lpg_percent": values.get("lpg_percent") if fresh else None,
        "lpg_weight_kg": values.get("lpg_weight_kg") if fresh else None,
        "lpg_config": device.get("lpg_config"),
        "ppm_calibrated": ppm_calibrated,
        "gas_condition": gas_info.get("gas_condition") if (fresh and ppm_calibrated) else None,
        "estimated_ppm": gas_info.get("estimated_ppm") if (fresh and ppm_calibrated) else None,
        "sample_at": obs.get("sample_at") if obs else None,
    }


def _build_notification_events(snapshot: Dict[str, Any], cycles: list[Dict[str, Any]]) -> list[Dict[str, Any]]:
    checked_at = snapshot.get("checked_at") or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    devices = snapshot.get("devices") or []
    labels_by_id = {d["source_id"]: d.get("label") or d["source_id"] for d in devices if d.get("source_id")}
    events: list[Dict[str, Any]] = []

    for device in devices:
        source_id = device["source_id"]
        label = device.get("label") or source_id
        obs = device.get("observation")
        fresh = bool(obs and obs.get("freshness") == "fresh")
        sample_at = (obs or {}).get("sample_at") or checked_at

        if device.get("type") in ("washer", "dryer", "washer_dryer") and fresh:
            state = obs.get("state")
            if state == "ERROR":
                fault_code = obs.get("fault_code")
                detail = f"{label} reported fault {fault_code}" if fault_code else f"{label} entered fault state"
                events.append({
                    "id": f"live:machine:{source_id}:error",
                    "category": "machine",
                    "kind": "machine_fault",
                    "severity": "negative",
                    "title": "Machine fault",
                    "detail": detail,
                    "source_id": source_id,
                    "device_label": label,
                    "occurred_at": sample_at,
                    "active": True,
                })
            elif state == "RUNNING":
                prog = _format_program_label((obs.get("settings") or {}).get("program_id"))
                detail = f"{label} is running {prog}" if prog else f"{label} is running"
                events.append({
                    "id": f"live:machine:{source_id}:running",
                    "category": "machine",
                    "kind": "machine_running",
                    "severity": "info",
                    "title": "Machine running",
                    "detail": detail,
                    "source_id": source_id,
                    "device_label": label,
                    "occurred_at": sample_at,
                    "active": True,
                })

        elif device.get("type") == "lpg_edge_node":
            if device.get("maintenance_mode"):
                events.append({
                    "id": f"live:lpg:{source_id}:maintenance",
                    "category": "lpg",
                    "kind": "lpg_maintenance",
                    "severity": "warning",
                    "title": "LPG undergoing maintenance",
                    "detail": f"{label} is undergoing maintenance",
                    "source_id": source_id,
                    "device_label": label,
                    "occurred_at": sample_at,
                    "active": True,
                })
            if fresh and not device.get("maintenance_mode"):
                values = obs.get("values") or {}
                pct = values.get("lpg_percent")
                weight_kg = values.get("lpg_weight_kg")
                lpg_cfg = device.get("lpg_config")
                low_band = lpg_interpreter.resolve_low_lpg_band(pct, weight_kg, lpg_cfg)
                if low_band in ("critical", "low"):
                    using_weight_cfg = isinstance(lpg_cfg, dict) and (
                        lpg_cfg.get("low_lpg_warn_kg") is not None or lpg_cfg.get("low_lpg_crit_kg") is not None
                    )
                    has_weight = isinstance(weight_kg, (int, float)) and math.isfinite(weight_kg)
                    has_pct = isinstance(pct, (int, float)) and math.isfinite(pct)
                    detail_val = (
                        f"{label} at {weight_kg:.2f} kg remaining"
                        if (using_weight_cfg and has_weight)
                        else (f"{label} at {pct:.1f}% remaining" if has_pct else f"{label} below configured LPG threshold")
                    )
                    if low_band == "critical":
                        events.append({
                            "id": f"live:lpg:{source_id}:critical",
                            "category": "lpg",
                            "kind": "lpg_critical",
                            "severity": "negative",
                            "title": "LPG gas critically low",
                            "detail": detail_val,
                            "source_id": source_id,
                            "device_label": label,
                            "occurred_at": sample_at,
                            "active": True,
                        })
                    else:
                        events.append({
                            "id": f"live:lpg:{source_id}:low",
                            "category": "lpg",
                            "kind": "lpg_low",
                            "severity": "warning",
                            "title": "LPG gas level low",
                            "detail": detail_val,
                            "source_id": source_id,
                            "device_label": label,
                            "occurred_at": sample_at,
                            "active": True,
                        })
            if fresh:
                gas_info = device.get("gas_interpretation") or {}
                gas_cond = str(gas_info.get("gas_condition") or "")
                est_ppm = gas_info.get("estimated_ppm")
                if gas_cond == "critical" and isinstance(est_ppm, (int, float)):
                    events.append({
                        "id": f"live:lpg:{source_id}:gas_critical",
                        "category": "lpg",
                        "kind": "lpg_gas_critical",
                        "severity": "negative",
                        "title": "LPG gas leak critical",
                        "detail": f"{label} estimated {est_ppm:.0f} ppm (MQ-6)",
                        "source_id": source_id,
                        "device_label": label,
                        "occurred_at": sample_at,
                        "active": True,
                    })
                elif gas_cond == "warning" and isinstance(est_ppm, (int, float)):
                    events.append({
                        "id": f"live:lpg:{source_id}:gas_warning",
                        "category": "lpg",
                        "kind": "lpg_gas_warning",
                        "severity": "warning",
                        "title": "LPG gas elevated",
                        "detail": f"{label} estimated {est_ppm:.0f} ppm (MQ-6)",
                        "source_id": source_id,
                        "device_label": label,
                        "occurred_at": sample_at,
                        "active": True,
                    })
                if device.get("weight_valid") is False or device.get("scale_fault"):
                    scale_detail = (
                        f"{label} reported negative scale reading; check tare or load cell"
                        if device.get("scale_fault_reason") == "negative_weight"
                        else f"{label} reported an invalid scale reading; check wiring or tare"
                    )
                    events.append({
                        "id": f"live:lpg:{source_id}:scale_fault",
                        "category": "lpg",
                        "kind": "lpg_scale_fault",
                        "severity": "warning",
                        "title": "LPG scale fault",
                        "detail": scale_detail,
                        "source_id": source_id,
                        "device_label": label,
                        "occurred_at": sample_at,
                        "active": True,
                    })

    for row in cycles:
        outcome = str(row.get("outcome") or "").strip().lower()
        source_id = row["source_id"]
        label = labels_by_id.get(source_id, source_id)
        prog = _format_program_label(row.get("program_id")) or "cycle"
        dur_s = int(row.get("running_seconds") or 0)
        occurred_at = _utc_iso(row.get("finished_at")) or _utc_iso(row.get("started_at")) or checked_at

        if outcome in ("fault", "error"):
            kind, severity, title = "machine_fault", "negative", "Machine fault"
            detail = f"{label} stopped with fault during {prog} ({dur_s} s)"
        elif outcome == "completed":
            kind, severity, title = "machine_completed", "positive", "Cycle completed"
            detail = f"{label} finished {prog} ({dur_s} s)"
        else:
            kind, severity, title = "machine_stopped", "neutral", "Cycle stopped"
            detail = f"{label} stopped {prog} ({dur_s} s)"

        events.append({
            "id": f"cycle:{row['cycle_id']}:{outcome or 'event'}",
            "category": "machine",
            "kind": kind,
            "severity": severity,
            "title": title,
            "detail": detail,
            "source_id": source_id,
            "device_label": label,
            "occurred_at": occurred_at,
            "active": False,
        })

    events.sort(key=lambda item: (item.get("occurred_at") or "", 1 if item.get("active") else 0), reverse=True)
    return events


@app.route("/api/dashboard/notifications")
@_staff_auth_required
def dashboard_notifications():
    category = (request.args.get("category") or "all").strip().lower()
    if category not in ("all", "machine", "lpg"):
        return jsonify({"error": "Invalid notification category"}), 400
    limit_raw = request.args.get("limit")
    if limit_raw is None or limit_raw == "":
        limit = 100
    else:
        try:
            limit = int(limit_raw)
        except ValueError:
            return jsonify({"error": "Invalid notification limit"}), 400
        if not 1 <= limit <= 200:
            return jsonify({"error": "Invalid notification limit"}), 400

    try:
        snapshot = _dashboard_snapshot()
        gateway = snapshot.get("gateway") or {}
        stored = gateway_config.get_stored_gateway_credentials()
        gateway_id = stored[0] if stored else None
        if not gateway_id:
            return jsonify({
                "gateway": gateway,
                "checked_at": snapshot.get("checked_at"),
                "devices": [],
                "events": [],
            })
        cycles = _recent_machine_cycles(gateway_id, limit=100) if gateway_id else []
    except Exception as error:
        logger.warning("Local notifications unavailable (%s)", type(error).__name__)
        return jsonify({"error": "Local dashboard data unavailable"}), 503

    events = _build_notification_events(snapshot, cycles)
    if category != "all":
        events = [event for event in events if event["category"] == category]

    return jsonify({
        "gateway": gateway,
        "checked_at": snapshot.get("checked_at"),
        "devices": [_notification_device_summary(device) for device in snapshot.get("devices") or []],
        "events": events[:limit],
    })


@app.route("/api/dashboard/history")
@_staff_auth_required
def dashboard_history():
    """Diagnostic recent records for this gateway; never used as current state."""
    try:
        category, period, delivery, since, page = _telemetry_history_query(
            request.args.get("category", "lpg"),
            request.args.get("period", "all"),
            request.args.get("delivery", "all"),
            request.args.get("page", "1"),
            datetime.now(timezone.utc),
        )
    except ValueError as error:
        return jsonify({"error": str(error)}), 400

    page_size = 10
    try:
        conn = get_db_connection()
        try:
            gateway = _local_gateway_binding(conn)
            if not gateway.get("gateway_id"):
                return jsonify({
                    "category": category,
                    "period": period,
                    "delivery": delivery,
                    "page": 1,
                    "page_size": page_size,
                    "total": 0,
                    "total_pages": 1,
                    "records": [],
                })
            gateway_id = gateway["gateway_id"]
            with conn.cursor() as cursor:
                cursor.execute(
                    """SELECT source_id, device_type
                       FROM device_registry
                       WHERE gateway_id=%s""",
                    (gateway_id,),
                )
                reg_rows = cursor.fetchall()
                target_ids = [
                    row["source_id"] for row in reg_rows
                    if (category == "lpg" and row.get("device_type") == "lpg_edge_node")
                    or (category == "machine" and row.get("device_type") in ("washer", "dryer", "washer_dryer"))
                ]

                if target_ids:
                    placeholders = ", ".join(["%s"] * len(target_ids))
                    where_parts = ["gateway_id=%s", f"source_id IN ({placeholders})"]
                    params: tuple[Any, ...] = (gateway_id, *target_ids)
                else:
                    fallback_kind = "physical" if category == "lpg" else "simulated"
                    where_parts = ["gateway_id=%s", "source_id IS NOT NULL", "source_kind=%s"]
                    params = (gateway_id, fallback_kind)

                if delivery == "pending":
                    where_parts.append("quarantine_reason IS NULL AND is_synced=0")
                elif delivery == "quarantined":
                    where_parts.append("(quarantine_reason IS NOT NULL OR is_synced=-1)")

                if since is not None:
                    where_parts.append("recorded_at>=%s")
                    params = (*params, since)

                where_sql = " AND ".join(where_parts)
                cursor.execute(f"SELECT COUNT(*) AS total FROM sensor_telemetry WHERE {where_sql}", params)
                count_row = cursor.fetchone()
                total = int(count_row["total"]) if count_row else 0
                total_pages = max(1, math.ceil(total / page_size))
                page = min(page, total_pages)
                offset = (page - 1) * page_size

                cursor.execute(
                    f"""SELECT record_id, source_id, recorded_at, gateway_receipt_at,
                               source_time_quality, source_kind, quality_metadata, data_payload,
                               is_synced, quarantine_reason
                        FROM sensor_telemetry
                        WHERE {where_sql}
                        ORDER BY id DESC
                        LIMIT %s OFFSET %s""",
                    (*params, page_size, offset),
                )
                return jsonify({
                    "category": category,
                    "period": period,
                    "delivery": delivery,
                    "page": page,
                    "page_size": page_size,
                    "total": total,
                    "total_pages": total_pages,
                    "records": [_observation(row) for row in cursor.fetchall()],
                })
        finally:
            conn.close()
    except Exception as error:
        logger.warning("Local diagnostic history unavailable (%s)", type(error).__name__)
        return jsonify({"error": "Local diagnostic history unavailable"}), 503


@app.route("/api/telemetry/latest")
@_staff_auth_required
def get_latest():
    """Legacy local route: return only the newest approved, attributable observation."""
    try:
        snapshot = _dashboard_snapshot()
    except Exception:
        return jsonify({"error": "Local telemetry unavailable"}), 503
    observed = [d for d in snapshot["devices"] if d["observation"]]
    if not observed:
        return jsonify({"error": "No approved records found"}), 404
    return jsonify(max(observed, key=lambda d: d["observation"]["sample_at"] or ""))


@app.route("/api/telemetry/history")
@_staff_auth_required
def get_history():
    """Legacy local route scoped to approved devices on the current gateway."""
    try:
        snapshot = _dashboard_snapshot()
        stored = gateway_config.get_stored_gateway_credentials()
        gateway_id = stored[0] if stored else None
        if not gateway_id:
            return jsonify([])
        conn = get_db_connection()
        try:
            with conn.cursor() as cursor:
                cursor.execute(
                    """SELECT t.record_id, t.source_id, t.recorded_at, t.gateway_receipt_at,
                              t.source_time_quality, t.source_kind, t.quality_metadata,
                              t.data_payload, t.is_synced, t.quarantine_reason
                       FROM sensor_telemetry t JOIN device_registry d ON d.source_id=t.source_id
                       WHERE t.gateway_id=%s
                         AND (t.quarantine_reason IS NULL OR t.quarantine_reason='pre_pairing_local')
                         AND d.status IN ('active', 'maintenance')
                       ORDER BY t.id DESC LIMIT 20""", (gateway_id,),
                )
                return jsonify([_observation(row) for row in cursor.fetchall()])
        finally:
            conn.close()
    except Exception:
        return jsonify({"error": "Local telemetry unavailable"}), 503


@app.route("/api/health")
def health():
    try:
        conn = get_db_connection()
        with conn.cursor() as cursor:
            cursor.execute("SELECT 1;")
        conn.close()
        return jsonify({"status": "healthy", "database": "connected"}), 200
    except Exception:
        return jsonify({"status": "degraded", "database": "unavailable"}), 503


@app.after_request
def prevent_private_cache(response):
    if not request.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store"
    return response


def _waitress_serve_kwargs() -> Dict[str, Any]:
    bind_host = os.getenv("SPINSENSE_DASHBOARD_BIND", "127.0.0.1")
    kwargs: Dict[str, Any] = {
        "host": bind_host,
        "port": 5000,
        "threads": 4,
    }
    if (
        os.getenv("SPINSENSE_TRUST_LOCAL_PROXY", "").strip() == "1"
        and bind_host in TRUSTED_LOCAL_PROXY_PEERS
    ):
        kwargs["trusted_proxy"] = bind_host
        kwargs["trusted_proxy_headers"] = {
            "x-forwarded-for",
            "x-forwarded-host",
            "x-forwarded-proto",
        }
        kwargs["trusted_proxy_count"] = 1
        kwargs["clear_untrusted_proxy_headers"] = True
    return kwargs


if __name__ == "__main__":
    from waitress import serve
    serve(app, **_waitress_serve_kwargs())
