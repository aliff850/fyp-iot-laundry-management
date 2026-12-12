#!/usr/bin/env python3
"""Provision or rotate a per-device Mosquitto MQTT account on the Pi 5 gateway.

Uses the device's stable source_id as the MQTT username so the existing
`/etc/mosquitto/spinsense.acl` `%u` pattern rules (`local/devices/%u/...`)
automatically enforce least-privilege access without mutating or overwriting
the ACL file.

Usage on Pi 5:
  sudo python3 /home/aliff850/edge_gateway/scripts/provision_mqtt_device.py <source_id>
"""

from __future__ import annotations

import argparse
import getpass
import os
import re
import secrets
import shutil
import subprocess
import sys
from pathlib import Path

SOURCE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
PASSWD_PATH = Path("/etc/mosquitto/spinsense.passwd")
ACL_PATH = Path("/etc/mosquitto/spinsense.acl")
REQUIRED_ACL_PATTERNS = (
    "pattern write local/devices/%u/telemetry",
    "pattern write local/devices/%u/presence",
    "pattern read  local/devices/%u/mode",
)


def verify_acl_patterns(acl_path: Path = ACL_PATH) -> tuple[bool, list[str]]:
    if not acl_path.is_file():
        return False, [f"ACL file missing: {acl_path}"]
    text = acl_path.read_text(encoding="utf-8", errors="replace")
    normalized_lines = {" ".join(line.strip().split()) for line in text.splitlines()}
    missing = [
        pat for pat in REQUIRED_ACL_PATTERNS
        if " ".join(pat.split()) not in normalized_lines
    ]
    return len(missing) == 0, missing


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Add or rotate a least-privilege Mosquitto device identity matching source_id."
    )
    parser.add_argument("source_id", help="Stable topic-safe device source_id (e.g., lpg-node-02, washer-sim-02)")
    parser.add_argument(
        "--generate-password",
        action="store_true",
        help="Generate a random 24-character MQTT password and print it once for firmware config.",
    )
    parser.add_argument(
        "--no-reload",
        action="store_true",
        help="Do not reload mosquitto.service after updating spinsense.passwd.",
    )
    args = parser.parse_args()

    source_id = args.source_id.strip()
    if not SOURCE_ID_RE.fullmatch(source_id):
        print("Error: source_id must match ^[A-Za-z0-9_-]{1,100}$", file=sys.stderr)
        return 2

    if os.geteuid() != 0:
        print("Error: run with sudo so /etc/mosquitto/spinsense.passwd can be updated.", file=sys.stderr)
        return 1

    if shutil.which("mosquitto_passwd") is None:
        print("Error: mosquitto_passwd not found on PATH.", file=sys.stderr)
        return 1

    ok, missing = verify_acl_patterns(ACL_PATH)
    if not ok:
        print(
            "Warning: /etc/mosquitto/spinsense.acl does not contain all expected %u pattern rules:\n  - "
            + "\n  - ".join(missing)
            + "\nReview /etc/mosquitto/spinsense.acl against pi5/spinsense.acl.local before connecting the device.",
            file=sys.stderr,
        )

    if args.generate_password:
        password = secrets.token_urlsafe(18)
    else:
        password = getpass.getpass(f"Enter MQTT password for {source_id}: ")
        confirm = getpass.getpass("Confirm MQTT password: ")
        if not password or len(password) < 8:
            print("Error: password must be at least 8 characters.", file=sys.stderr)
            return 2
        if password != confirm:
            print("Error: passwords did not match.", file=sys.stderr)
            return 2

    PASSWD_PATH.parent.mkdir(parents=True, exist_ok=True)
    if not PASSWD_PATH.exists():
        PASSWD_PATH.touch(mode=0o640)

    # Pass password safely via stdin/batch without exposing it in shell history
    result = subprocess.run(
        ["mosquitto_passwd", "-b", str(PASSWD_PATH), source_id, password],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        print(f"Error: mosquitto_passwd failed: {result.stderr.strip()}", file=sys.stderr)
        return result.returncode

    if not args.no_reload:
        reload_res = subprocess.run(
            ["systemctl", "reload", "mosquitto"],
            capture_output=True,
            text=True,
            check=False,
        )
        if reload_res.returncode != 0:
            subprocess.run(["systemctl", "restart", "mosquitto"], check=False)

    print(f"Provisioned MQTT identity '{source_id}' in {PASSWD_PATH}.")
    if args.generate_password:
        print(f"Generated MQTT password (copy into device_config.h / terminal_config.h): {password}")
    print(f"Configure firmware with MQTT username = '{source_id}' and source_id = '{source_id}'.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
