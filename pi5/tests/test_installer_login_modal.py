"""Tests for Pi 5 dashboard session-based installer login modal endpoints."""

import sys
from pathlib import Path

from werkzeug.security import generate_password_hash

PI5_ROOT = Path(__file__).resolve().parent.parent
DASHBOARD_DIR = PI5_ROOT / "dashboard"
if str(PI5_ROOT) not in sys.path:
    sys.path.insert(0, str(PI5_ROOT))
if str(DASHBOARD_DIR) not in sys.path:
    sys.path.insert(0, str(DASHBOARD_DIR))

import dashboard as pi_dashboard


def test_installer_modal_login_rejects_wrong_credentials_without_basic_prompt(monkeypatch):
    monkeypatch.setattr(pi_dashboard, "SETUP_USERNAME", "installer")
    monkeypatch.setattr(pi_dashboard, "SETUP_PASSWORD_HASH", generate_password_hash("CorrectPass!9"))
    monkeypatch.setattr(pi_dashboard, "SETUP_CSRF_SECRET", "test-csrf-secret")
    pi_dashboard.app.secret_key = "test-session-secret"
    pi_dashboard._FAILED_LOGINS.clear()

    client = pi_dashboard.app.test_client()

    # Wrong password returns 401 JSON with clean error and no WWW-Authenticate popup header
    bad = client.post(
        "/api/setup/login",
        json={"username": "installer", "password": "wrong"},
        headers={"Accept": "application/json", "X-Requested-With": "fetch"},
    )
    assert bad.status_code == 401
    assert "WWW-Authenticate" not in bad.headers
    assert bad.get_json()["error"] == "Incorrect installer username or password."

    # Correct credentials set installer session and return CSRF token
    good = client.post(
        "/api/setup/login",
        json={"username": "installer", "password": "CorrectPass!9"},
        headers={"Accept": "application/json", "X-Requested-With": "fetch"},
    )
    assert good.status_code == 200
    data = good.get_json()
    assert data["authenticated"] is True
    assert data["csrf_token"]

    # Logout clears installer session
    out = client.post(
        "/api/setup/logout",
        headers={"Accept": "application/json", "X-Requested-With": "fetch"},
    )
    assert out.status_code == 200
    assert out.get_json()["authenticated"] is False

    # Subsequent fetch to /api/setup/gateway returns 401 without WWW-Authenticate popup
    unauth = client.get(
        "/api/setup/gateway",
        headers={"Accept": "application/json", "X-Requested-With": "fetch"},
    )
    assert unauth.status_code == 401
    assert "WWW-Authenticate" not in unauth.headers


def test_first_time_setup_and_in_dashboard_password_reset(monkeypatch, tmp_path):
    auth_file = tmp_path / "local_auth.json"
    monkeypatch.setenv("SPINSENSE_AUTH_FILE", str(auth_file))
    monkeypatch.setattr(pi_dashboard, "STAFF_USERNAME", "")
    monkeypatch.setattr(pi_dashboard, "STAFF_PASSWORD_HASH", "")
    monkeypatch.setattr(pi_dashboard, "SETUP_USERNAME", "")
    monkeypatch.setattr(pi_dashboard, "SETUP_PASSWORD_HASH", "")
    monkeypatch.setattr(pi_dashboard, "SETUP_CSRF_SECRET", "")
    pi_dashboard._FAILED_LOGINS.clear()

    client = pi_dashboard.app.test_client()

    # /login redirects to /setup when unconfigured
    r_login = client.get("/login")
    assert r_login.status_code == 302
    assert r_login.headers["Location"].endswith("/setup")

    # Complete first-time setup
    r_setup = client.post(
        "/setup",
        json={
            "staff_username": "staff01",
            "staff_password": "StaffPassword!1",
            "setup_username": "installer01",
            "setup_password": "InstallerPass!1",
        },
        headers={"Origin": "http://localhost"},
    )
    assert r_setup.status_code == 201
    assert auth_file.is_file()

    # /setup is permanently locked afterward
    r_setup_again = client.post(
        "/setup",
        json={
            "staff_username": "x",
            "staff_password": "StaffPassword!2",
            "setup_username": "y",
            "setup_password": "InstallerPass!2",
        },
        headers={"Origin": "http://localhost"},
    )
    assert r_setup_again.status_code == 403

    # Sign in as installer
    r_inst = client.post(
        "/api/setup/login",
        json={"username": "installer01", "password": "InstallerPass!1"},
        headers={"Origin": "http://localhost", "Accept": "application/json"},
    )
    assert r_inst.status_code == 200
    csrf = r_inst.get_json()["csrf_token"]

    # Reset staff password
    r_reset_staff = client.post(
        "/api/setup/reset-passwords",
        json={"target": "staff", "new_password": "NewStaffPass!2"},
        headers={"Origin": "http://localhost", "X-Setup-CSRF": csrf},
    )
    assert r_reset_staff.status_code == 200
    assert r_reset_staff.get_json()["updated"] is True

    # Reset installer password requires current installer password
    r_bad_inst = client.post(
        "/api/setup/reset-passwords",
        json={"target": "installer", "current_password": "wrong", "new_password": "NewInstPass!2"},
        headers={"Origin": "http://localhost", "X-Setup-CSRF": csrf},
    )
    assert r_bad_inst.status_code == 401

    r_good_inst = client.post(
        "/api/setup/reset-passwords",
        json={"target": "installer", "current_password": "InstallerPass!1", "new_password": "NewInstPass!2"},
        headers={"Origin": "http://localhost", "X-Setup-CSRF": csrf},
    )
    assert r_good_inst.status_code == 200
    assert r_good_inst.get_json()["updated"] is True

