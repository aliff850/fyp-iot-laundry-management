"""Focused unit tests for public internet QR demo checkouts and gateway command sync."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import os
from pathlib import Path
import sys
from unittest.mock import MagicMock
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_SECRET_KEY", "test-secret")
os.environ.setdefault("DATABASE_URL", "postgresql://user:pass@localhost/db")

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import demo_checkouts
import machine_operations
import main


ORG_ID = UUID("11111111-1111-1111-1111-111111111111")
BRANCH_ID = UUID("22222222-2222-2222-2222-222222222222")
GATEWAY_ID = UUID("33333333-3333-3333-3333-333333333333")
DEVICE_ID = UUID("44444444-4444-4444-4444-444444444444")


def _gateway():
    return {
        "id": GATEWAY_ID,
        "status": "active",
        "organization_id": ORG_ID,
        "branch_id": BRANCH_ID,
    }


def _reset_rate_limits():
    demo_checkouts._READ_ATTEMPTS.clear()
    demo_checkouts._CONFIRM_TOKEN_ATTEMPTS.clear()
    demo_checkouts._CONFIRM_IP_ATTEMPTS.clear()


def test_edge_demo_checkout_create_and_idempotency(monkeypatch):
    _reset_rate_limits()
    conn = MagicMock()
    req_id = uuid4()
    token = "a1b2c3d4e5f60718293a4b5c6d7e8f90"
    t_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
    s_hash = "b" * 64
    expires = datetime.now(timezone.utc) + timedelta(minutes=5)

    conn.execute.return_value.fetchone.side_effect = [
        # 1st call: active device -> existing request
        {
            "id": DEVICE_ID,
            "organization_id": ORG_ID,
            "branch_id": BRANCH_ID,
            "gateway_id": GATEWAY_ID,
            "source_id": "washer-sim-01",
            "device_type": "washer",
            "source_kind": "simulated",
        },
        None,
        # 2nd call (idempotent retry): active device -> matching existing row
        {
            "id": DEVICE_ID,
            "organization_id": ORG_ID,
            "branch_id": BRANCH_ID,
            "gateway_id": GATEWAY_ID,
            "source_id": "washer-sim-01",
            "device_type": "washer",
            "source_kind": "simulated",
        },
        {
            "id": uuid4(),
            "gateway_id": GATEWAY_ID,
            "device_id": DEVICE_ID,
            "token_hash": t_hash,
            "program_id": "quick",
            "settings_hash": s_hash,
            "expires_at": expires,
            "confirmed_at": None,
            "cancelled_at": None,
            "command_id": None,
        },
    ]

    @contextmanager
    def database(**_kwargs):
        yield conn

    monkeypatch.setattr(demo_checkouts, "_database", database)
    main.app.dependency_overrides[demo_checkouts._gateway] = _gateway
    try:
        client = TestClient(main.app)
        body = {
            "request_id": str(req_id),
            "source_id": "washer-sim-01",
            "token_hash": t_hash,
            "program_id": "quick",
            "program_name": "Quick",
            "price_myr": "4.00",
            "settings_hash": s_hash,
            "expires_at": expires.isoformat(),
        }
        res1 = client.post("/edge/demo-checkouts", json=body)
        assert res1.status_code == 200
        assert res1.json() == {
            "accepted": True,
            "request_id": str(req_id),
            "status": "awaiting_demo_payment",
        }
        supersede_calls = [
            call for call in conn.execute.call_args_list
            if "update public.demo_checkouts" in str(call.args[0]).lower()
            and "set cancelled_at" in str(call.args[0]).lower()
        ]
        assert len(supersede_calls) == 1
        assert "confirmed_at is null" in str(supersede_calls[0].args[0]).lower()
        assert "command_id is null" in str(supersede_calls[0].args[0]).lower()

        res2 = client.post("/edge/demo-checkouts", json=body)
        assert res2.status_code == 200
        assert res2.json()["status"] == "awaiting_demo_payment"
    finally:
        main.app.dependency_overrides.clear()


def test_edge_demo_checkout_cancel_preserves_confirmed(monkeypatch):
    _reset_rate_limits()
    conn = MagicMock()
    req_id = uuid4()
    conn.execute.return_value.fetchone.side_effect = [
        {
            "id": uuid4(),
            "confirmed_at": datetime.now(timezone.utc),
            "cancelled_at": None,
            "command_id": uuid4(),
            "expires_at": datetime.now(timezone.utc) + timedelta(minutes=3),
        },
        {
            "id": uuid4(),
            "confirmed_at": None,
            "cancelled_at": None,
            "command_id": None,
            "expires_at": datetime.now(timezone.utc) + timedelta(minutes=3),
        },
    ]

    @contextmanager
    def database(**_kwargs):
        yield conn

    monkeypatch.setattr(demo_checkouts, "_database", database)
    main.app.dependency_overrides[demo_checkouts._gateway] = _gateway
    try:
        client = TestClient(main.app)
        res_confirmed = client.post(f"/edge/demo-checkouts/{req_id}/cancel")
        assert res_confirmed.status_code == 200
        assert res_confirmed.json() == {"accepted": True, "status": "confirmed"}

        res_cancelled = client.post(f"/edge/demo-checkouts/{req_id}/cancel")
        assert res_cancelled.status_code == 200
        assert res_cancelled.json() == {"accepted": True, "status": "cancelled"}
    finally:
        main.app.dependency_overrides.clear()


def test_public_demo_checkout_get_and_confirm_creates_start_command(monkeypatch):
    _reset_rate_limits()
    token = "a1b2c3d4e5f60718293a4b5c6d7e8f90"
    t_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
    s_hash = "c" * 64
    checkout_id = uuid4()
    req_id = uuid4()
    cmd_id = uuid4()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(minutes=4)

    base_row = {
        "id": checkout_id,
        "request_id": req_id,
        "token_hash": t_hash,
        "device_id": DEVICE_ID,
        "gateway_id": GATEWAY_ID,
        "branch_id": BRANCH_ID,
        "organization_id": ORG_ID,
        "source_id": "washer-sim-01",
        "program_id": "quick",
        "program_name": "Quick",
        "price_myr": Decimal("4.00"),
        "settings_hash": s_hash,
        "command_id": None,
        "created_at": now,
        "expires_at": expires,
        "confirmed_at": None,
        "cancelled_at": None,
        "machine_label": "Washer 1",
        "device_status": "active",
        "device_source_kind": "simulated",
        "device_type": "washer",
        "branch_name": "MSU Shah Alam",
        "branch_service_status": "open",
        "gateway_status": "active",
        "command_status": None,
        "command_reason": None,
        "state_payload": {"state": "idle", "remaining_seconds": None},
        "cloud_seen_at": now,
    }
    confirmed_row = {
        **base_row,
        "command_id": cmd_id,
        "confirmed_at": now,
        "command_status": "queued",
    }

    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        base_row,       # GET lookup
        base_row,       # POST confirm lock row
        None,           # pending machine_commands check
        confirmed_row,  # refreshed row after update
    ]

    @contextmanager
    def database(**_kwargs):
        yield conn

    monkeypatch.setattr(demo_checkouts, "_database", database)
    client = TestClient(main.app)

    bad_res = client.get("/public/demo-checkouts/bad")
    assert bad_res.status_code == 404

    get_res = client.get(f"/public/demo-checkouts/{token}")
    assert get_res.status_code == 200
    assert get_res.headers.get("cache-control") == "no-store"
    assert get_res.headers.get("referrer-policy") == "no-referrer"
    assert get_res.json()["status"] == "awaiting_demo_payment"
    assert get_res.json()["price_myr"] == "4.00"
    assert get_res.json()["branch_name"] == "MSU Shah Alam"

    confirm_res = client.post(f"/public/demo-checkouts/{token}/confirm")
    assert confirm_res.status_code == 200
    assert confirm_res.json()["status"] == "confirmed"
    assert confirm_res.json()["command_status"] == "queued"

    insert_call = next(
        call for call in conn.execute.call_args_list if "insert into public.machine_commands" in call.args[0]
    )
    assert "actor_user_id" in insert_call.args[0]
    assert "null" in insert_call.args[0]
    args_jsonb = insert_call.args[1][5]
    assert args_jsonb.obj == {"program_id": "quick", "settings_hash": s_hash}


def test_poll_machine_commands_includes_demo_checkout_metadata(monkeypatch):
    conn = MagicMock()
    cmd_id = uuid4()
    demo_req_id = uuid4()
    now = datetime.now(timezone.utc)
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": cmd_id,
            "action": "start",
            "arguments": {"program_id": "quick", "settings_hash": "c" * 64},
            "expires_at": now + timedelta(seconds=30),
            "source_id": "washer-sim-01",
            "demo_request_id": demo_req_id,
            "demo_confirmed_at": now,
        }
    ]

    @contextmanager
    def database(**_kwargs):
        yield conn

    monkeypatch.setattr(machine_operations, "_database", database)
    main.app.dependency_overrides[machine_operations._gateway] = _gateway
    try:
        client = TestClient(main.app)
        res = client.get("/edge/machine-commands")
        assert res.status_code == 200
        commands = res.json()["commands"]
        assert len(commands) == 1
        assert commands[0]["arguments"] == {"program_id": "quick", "settings_hash": "c" * 64}
        assert commands[0]["demo_checkout"] == {
            "request_id": str(demo_req_id),
            "confirmed_at": now.isoformat(),
        }
    finally:
        main.app.dependency_overrides.clear()
