"""Manage Pi 5 dashboard local staff credentials and unique installer code in local_auth.json."""

import argparse
import getpass
from pathlib import Path
import secrets
import sys
from typing import Optional

from werkzeug.security import generate_password_hash

_GATEWAY_DIR = Path(__file__).resolve().parent.parent
_DASHBOARD_DIR = _GATEWAY_DIR / "dashboard"
if str(_DASHBOARD_DIR) not in sys.path:
    sys.path.insert(0, str(_DASHBOARD_DIR))

import local_auth  # noqa: E402

_PASS_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%"
_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def generate_staff_password(length: int = 14) -> str:
    return "".join(secrets.choice(_PASS_ALPHABET) for _ in range(length))


def generate_installer_code() -> str:
    raw = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(12))
    return f"{raw[:4]}-{raw[4:8]}-{raw[8:12]}"


def _prompt_secret(prompt_label: str) -> str:
    first = getpass.getpass(f"{prompt_label} (at least 8 characters): ")
    confirm = getpass.getpass("Confirm value: ")
    if len(first) < 8 or first != confirm:
        raise ValueError("Values must match and contain at least 8 characters")
    return first


def update_local_credentials(
    *,
    target: str,
    auth_path: Optional[Path] = None,
    env_path: Optional[Path] = None,
    staff_username: str = "",
    staff_password: str = "",
    installer_code: str = "",
    generate: bool = False,
) -> dict[str, str]:
    """Update staff credentials and/or installer code in local_auth.json while preserving untouched fields."""
    if target not in ("staff", "installer", "both"):
        raise ValueError("target must be 'staff', 'installer', or 'both'")

    resolved_auth = auth_path or local_auth.resolve_auth_file_path()
    resolved_env = env_path or (resolved_auth.parent / ".env")

    defaults = local_auth.read_env_auth_defaults(resolved_env)
    stored = local_auth.load_local_auth_file(resolved_auth)
    merged: dict[str, str] = {
        "staff_username": stored.get("staff_username") or defaults.get("staff_username") or "staff",
        "staff_password_hash": stored.get("staff_password_hash") or defaults.get("staff_password_hash", ""),
        "installer_code_hash": (
            stored.get("installer_code_hash")
            or stored.get("setup_password_hash")
            or defaults.get("installer_code_hash", "")
        ),
        "setup_csrf_secret": (
            stored.get("setup_csrf_secret")
            or defaults.get("setup_csrf_secret")
            or secrets.token_hex(32)
        ),
        "session_secret": (
            stored.get("session_secret")
            or defaults.get("session_secret")
            or secrets.token_hex(32)
        ),
    }

    issued: dict[str, str] = {}
    if target in ("staff", "both"):
        if staff_username.strip():
            clean_user = staff_username.strip()
            if len(clean_user) < 2 or len(clean_user) > 64:
                raise ValueError("Staff username must be 2–64 characters")
            merged["staff_username"] = clean_user
        secret_pass = generate_staff_password() if generate and not staff_password else staff_password
        if not secret_pass:
            secret_pass = _prompt_secret(f"New staff password for '{merged['staff_username']}'")
        if len(secret_pass) < 8:
            raise ValueError("Staff password must be at least 8 characters")
        merged["staff_password_hash"] = generate_password_hash(secret_pass)
        issued["staff_username"] = merged["staff_username"]
        if generate and not staff_password:
            issued["staff_password"] = secret_pass

    if target in ("installer", "both"):
        secret_code = (generate_installer_code() if generate and not installer_code else installer_code).strip()
        if not secret_code:
            secret_code = _prompt_secret("New unique Installer Code").strip()
        if len(secret_code) < 8:
            raise ValueError("Installer code must be at least 8 characters")
        merged["installer_code_hash"] = generate_password_hash(secret_code)
        if generate and not installer_code:
            issued["installer_code"] = secret_code

    local_auth.save_local_auth_file(merged, path=resolved_auth)
    return issued


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Reset Pi 5 dashboard staff password or unique Installer Code.")
    parser.add_argument("--target", choices=("staff", "installer", "both"), help="Which credential to reset.")
    parser.add_argument("--username", default="", help="Optional new staff username (2–64 characters).")
    parser.add_argument("--password", default="", help="New staff password (non-interactive; avoid on shared shells).")
    parser.add_argument("--code", default="", help="New Installer Code (non-interactive; avoid on shared shells).")
    parser.add_argument("--generate", action="store_true", help="Auto-generate strong credentials and print once.")
    parser.add_argument("--auth-file", default="", help="Optional override path for local_auth.json.")
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _build_parser().parse_args(argv)
    target = args.target
    if not target:
        choice = input("Reset credential [1=staff password, 2=installer code, 3=both]: ").strip()
        mapping = {"1": "staff", "2": "installer", "3": "both", "staff": "staff", "installer": "installer", "both": "both"}
        target = mapping.get(choice.lower(), "")
        if not target:
            raise SystemExit("Cancelled: choose 1, 2, or 3.")

    auth_override = Path(args.auth_file) if args.auth_file else None
    issued = update_local_credentials(
        target=target,
        auth_path=auth_override,
        staff_username=args.username,
        staff_password=args.password,
        installer_code=args.code,
        generate=args.generate,
    )
    print("Updated Pi 5 local dashboard credentials in local_auth.json.")
    if "staff_username" in issued:
        print(f"Staff Username:  {issued['staff_username']}")
    if "staff_password" in issued:
        print(f"Staff Password:  {issued['staff_password']}")
    if "installer_code" in issued:
        print(f"Installer Code:  {issued['installer_code']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
