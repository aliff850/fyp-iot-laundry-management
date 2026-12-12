"""Tests for Pi 5 dashboard single-login + unique Installer Code unlock, reset, and recovery."""

import re
import sys
from pathlib import Path

from werkzeug.security import check_password_hash, generate_password_hash

PI5_ROOT = Path(__file__).resolve().parent.parent
DASHBOARD_DIR = PI5_ROOT / "dashboard"
SCRIPTS_DIR = PI5_ROOT / "scripts"
if str(PI5_ROOT) not in sys.path:
    sys.path.insert(0, str(PI5_ROOT))
if str(DASHBOARD_DIR) not in sys.path:
    sys.path.insert(0, str(DASHBOARD_DIR))
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import configure_staff  # noqa: E402
import dashboard as pi_dashboard  # noqa: E402
import local_auth  # noqa: E402


def _extract_staff_csrf(html_text: str) -> str:
    match = re.search(r'name="csrf_token"\s+value="([^"]+)"', html_text)
    assert match, "Expected staff csrf_token input in login.html"
    return match.group(1)


def test_installer_code_unlock_rejects_wrong_code_without_basic_prompt(monkeypatch):
    monkeypatch.setattr(pi_dashboard, "INSTALLER_CODE_HASH", generate_password_hash("ABCD-EFGH-JKLM"))
    monkeypatch.setattr(pi_dashboard, "SETUP_CSRF_SECRET", "test-csrf-secret")
    pi_dashboard.app.secret_key = "test-session-secret"
    pi_dashboard._FAILED_LOGINS.clear()

    client = pi_dashboard.app.test_client()

    # Wrong code returns 401 JSON with clean error and no WWW-Authenticate popup header
    bad = client.post(
        "/api/setup/login",
        json={"code": "WRONG-CODE"},
        headers={"Accept": "application/json", "X-Requested-With": "fetch"},
    )
    assert bad.status_code == 401
    assert "WWW-Authenticate" not in bad.headers
    assert bad.get_json()["error"] == "Incorrect installer code."

    # Correct Installer Code unlocks gateway setup without any secondary username
    good = client.post(
        "/api/setup/login",
        json={"code": "ABCD-EFGH-JKLM"},
        headers={"Accept": "application/json", "X-Requested-With": "fetch"},
    )
    assert good.status_code == 200
    data = good.get_json()
    assert data["authenticated"] is True
    assert data["csrf_token"]

    # Lock clears installer session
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


def test_first_time_setup_in_dashboard_reset_and_login_recovery(monkeypatch, tmp_path):
    auth_file = tmp_path / "local_auth.json"
    monkeypatch.setenv("SPINSENSE_AUTH_FILE", str(auth_file))
    monkeypatch.setattr(pi_dashboard, "STAFF_USERNAME", "")
    monkeypatch.setattr(pi_dashboard, "STAFF_PASSWORD_HASH", "")
    monkeypatch.setattr(pi_dashboard, "SETUP_USERNAME", "")
    monkeypatch.setattr(pi_dashboard, "INSTALLER_CODE_HASH", "")
    monkeypatch.setattr(pi_dashboard, "SETUP_CSRF_SECRET", "")
    monkeypatch.setattr(
        pi_dashboard,
        "_AUTH_FILE_STATE",
        (str(auth_file), None),
    )
    pi_dashboard._FAILED_LOGINS.clear()
    pi_dashboard._STAFF_FAILED_LOGINS.clear()

    client = pi_dashboard.app.test_client()

    # /login redirects to /setup when unconfigured
    r_login = client.get("/login")
    assert r_login.status_code == 302
    assert r_login.headers["Location"].endswith("/setup")

    # Complete first-time setup with staff account + unique Installer Code
    r_setup = client.post(
        "/setup",
        json={
            "staff_username": "staff01",
            "staff_password": "StaffPassword!1",
            "installer_code": "SPIN-7429-KXMQ",
        },
        headers={"Origin": "http://localhost"},
    )
    assert r_setup.status_code == 201
    assert auth_file.is_file()
    saved = local_auth.load_local_auth_file(auth_file)
    assert saved["staff_username"] == "staff01"
    assert "installer_code_hash" in saved
    assert "setup_username" not in saved

    # /setup is permanently locked afterward
    r_setup_again = client.post(
        "/setup",
        json={
            "staff_username": "x",
            "staff_password": "StaffPassword!2",
            "installer_code": "SPIN-9999-AAAA",
        },
        headers={"Origin": "http://localhost"},
    )
    assert r_setup_again.status_code == 403

    # Unlock Gateway setup with unique Installer Code
    r_inst = client.post(
        "/api/setup/login",
        json={"code": "SPIN-7429-KXMQ"},
        headers={"Origin": "http://localhost", "Accept": "application/json"},
    )
    assert r_inst.status_code == 200
    csrf = r_inst.get_json()["csrf_token"]

    # Reset staff password + username cleanly using Installer Code unlock
    r_reset_staff = client.post(
        "/api/setup/reset-passwords",
        json={"target": "staff", "new_username": "shift_lead", "new_password": "NewStaffPass!2"},
        headers={"Origin": "http://localhost", "X-Setup-CSRF": csrf},
    )
    assert r_reset_staff.status_code == 200
    assert r_reset_staff.get_json()["updated"] is True
    assert r_reset_staff.get_json()["staff_username"] == "shift_lead"

    # Rotate Installer Code requires verifying current Installer Code
    r_bad_inst = client.post(
        "/api/setup/reset-passwords",
        json={"target": "installer", "current_code": "WRONG-CODE", "new_password": "NEWC-ODE9-8877"},
        headers={"Origin": "http://localhost", "X-Setup-CSRF": csrf},
    )
    assert r_bad_inst.status_code == 401

    r_good_inst = client.post(
        "/api/setup/reset-passwords",
        json={"target": "installer", "current_code": "SPIN-7429-KXMQ", "new_password": "NEWC-ODE9-8877"},
        headers={"Origin": "http://localhost", "X-Setup-CSRF": csrf},
    )
    assert r_good_inst.status_code == 200
    assert r_good_inst.get_json()["updated"] is True

    # Self-service forgotten staff password recovery on /login using the new Installer Code
    login_page = client.get("/login")
    assert login_page.status_code == 200
    staff_csrf = _extract_staff_csrf(login_page.get_data(as_text=True))

    bad_recover = client.post(
        "/login/reset-staff",
        data={
            "csrf_token": staff_csrf,
            "installer_code": "SPIN-7429-KXMQ",
            "new_password": "RecoveredPass!9",
        },
        headers={"Origin": "http://localhost"},
    )
    assert bad_recover.status_code == 401

    good_recover = client.post(
        "/login/reset-staff",
        data={
            "csrf_token": staff_csrf,
            "installer_code": "NEWC-ODE9-8877",
            "new_password": "RecoveredPass!9",
        },
        headers={"Origin": "http://localhost"},
    )
    assert good_recover.status_code == 200
    assert b"Local staff password updated for shift_lead" in good_recover.data

    # Sign in with recovered staff password succeeds while old password fails
    bad_login = client.post(
        "/login",
        data={"csrf_token": staff_csrf, "username": "shift_lead", "password": "NewStaffPass!2"},
        headers={"Origin": "http://localhost"},
    )
    assert bad_login.status_code == 401

    ok_login = client.post(
        "/login",
        data={"csrf_token": staff_csrf, "username": "shift_lead", "password": "RecoveredPass!9"},
        headers={"Origin": "http://localhost"},
    )
    assert ok_login.status_code == 302


def test_cli_reset_updates_local_auth_from_env_defaults_and_reloads_live(monkeypatch, tmp_path):
    env_file = tmp_path / ".env"
    auth_file = tmp_path / "local_auth.json"
    old_staff_hash = generate_password_hash("EnvStaff!123")
    old_inst_hash = generate_password_hash("EnvInstaller!1")
    env_file.write_text(
        "\n".join([
            "SPINSENSE_STAFF_USERNAME=staff",
            f"SPINSENSE_STAFF_PASSWORD_HASH={old_staff_hash}",
            "SPINSENSE_STAFF_SESSION_SECRET=env-session-secret-1234",
            "SPINSENSE_SETUP_USERNAME=installer",
            f"SPINSENSE_SETUP_PASSWORD_HASH={old_inst_hash}",
            "SPINSENSE_SETUP_CSRF_SECRET=env-csrf-secret-1234",
        ]) + "\n",
        encoding="utf-8",
    )

    monkeypatch.setenv("SPINSENSE_AUTH_FILE", str(auth_file))
    creds = local_auth.effective_credentials(
        env_staff_user="staff",
        env_staff_hash=old_staff_hash,
        env_setup_user="installer",
        env_setup_hash=old_inst_hash,
        env_setup_csrf="env-csrf-secret-1234",
        env_session_secret="env-session-secret-1234",
        path=auth_file,
    )
    pi_dashboard._apply_credentials(creds)
    monkeypatch.setattr(pi_dashboard, "_AUTH_FILE_STATE", (str(auth_file), None))
    pi_dashboard._FAILED_LOGINS.clear()

    # Running CLI to generate a new Installer Code preserves .env staff login & secrets
    issued = configure_staff.update_local_credentials(
        target="installer",
        auth_path=auth_file,
        env_path=env_file,
        generate=True,
    )
    new_code = issued["installer_code"]
    assert len(new_code) == 14
    saved = local_auth.load_local_auth_file(auth_file)
    assert saved["staff_username"] == "staff"
    assert saved["staff_password_hash"] == old_staff_hash
    assert saved["session_secret"] == "env-session-secret-1234"
    assert check_password_hash(saved["installer_code_hash"], new_code)

    # Dashboard automatically reloads local_auth.json on disk change without restarting
    client = pi_dashboard.app.test_client()
    r_unlock = client.post(
        "/api/setup/login",
        json={"code": new_code},
        headers={"Origin": "http://localhost", "Accept": "application/json"},
    )
    assert r_unlock.status_code == 200
    assert r_unlock.get_json()["authenticated"] is True

