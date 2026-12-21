"""Focused gateway and device onboarding boundary and integration tests."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException

import edge
import gateways

USER_ID = "11111111-1111-1111-1111-111111111111"
ORG_ID = UUID("33333333-3333-3333-3333-333333333333")
BRANCH_ID = UUID("44444444-4444-4444-4444-444444444444")
CLAIM_ID = UUID("55555555-5555-5555-5555-555555555555")
GATEWAY_ID = UUID("66666666-6666-6666-6666-666666666666")
CANDIDATE_ID = UUID("77777777-7777-7777-7777-777777777777")
DEVICE_ID = UUID("88888888-8888-8888-8888-888888888888")


def member(role="owner", state="active"):
    return {
        "organization_id": ORG_ID,
        "state": state,
        "role": role,
        "active": True,
        "organization_state": "active",
    }


def branch_row():
    return {
        "id": BRANCH_ID,
        "organization_id": ORG_ID,
        "name": "MSU Shah Alam",
        "service_status": "closed",
        "primary_manager_user_id": UUID(USER_ID),
    }


def mock_db(conn):
    @contextmanager
    def db(**_kwargs):
        yield conn
    return db


# ==========================================
# Owner Gateway Claim Tests
# ==========================================

def test_issue_claim_rejects_non_owner(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member(role="branch_manager"),
    ]
    monkeypatch.setattr(gateways, "_database", mock_db(conn))

    payload = gateways.GatewayClaimCreate(request_id=uuid4())
    with pytest.raises(HTTPException) as exc:
        gateways.issue_gateway_claim(BRANCH_ID, payload, {"id": USER_ID})
    assert exc.value.status_code == 403


def test_issue_claim_conflicts_if_active_gateway_without_replacement(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member(),
        branch_row(),
        {"id": GATEWAY_ID},  # active gateway already exists!
    ]
    monkeypatch.setattr(gateways, "_database", mock_db(conn))

    payload = gateways.GatewayClaimCreate(request_id=uuid4())
    with pytest.raises(HTTPException) as exc:
        gateways.issue_gateway_claim(BRANCH_ID, payload, {"id": USER_ID})
    assert exc.value.status_code == 409


def test_issue_claim_conflicts_if_unconfirmed_claim_exists(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member(),
        branch_row(),
        None,  # active_gw
        {"id": CLAIM_ID, "status": "issued"},  # unconfirmed claim already active
    ]
    monkeypatch.setattr(gateways, "_database", mock_db(conn))

    payload = gateways.GatewayClaimCreate(request_id=uuid4())
    with pytest.raises(HTTPException) as exc:
        gateways.issue_gateway_claim(BRANCH_ID, payload, {"id": USER_ID})
    assert exc.value.status_code == 409


def test_confirm_gateway_claim_activates_gateway(monkeypatch):
    conn = MagicMock()
    conf_exp = datetime.now(timezone.utc) + timedelta(minutes=5)
    conn.execute.return_value.fetchone.side_effect = [
        member(),
        branch_row(),
        {
            "id": CLAIM_ID,
            "branch_id": BRANCH_ID,
            "status": "redeemed_pending",
            "gateway_id": GATEWAY_ID,
            "confirmation_expires_at": conf_exp,
            "replace_gateway_id": None,
        },
        {"id": GATEWAY_ID, "status": "awaiting_confirmation"},
    ]
    monkeypatch.setattr(gateways, "_database", mock_db(conn))

    payload = gateways.GatewayClaimConfirm(gateway_id=GATEWAY_ID)
    result = gateways.confirm_gateway_claim(BRANCH_ID, CLAIM_ID, payload, {"id": USER_ID})

    assert "activated" in result["message"]
    sql_calls = [c.args[0] for c in conn.execute.call_args_list]
    assert any("update public.gateways set status='active'" in q for q in sql_calls)
    assert any("update public.gateway_claims set status='confirmed'" in q for q in sql_calls)


def test_confirm_rejects_expired_claim(monkeypatch):
    conn = MagicMock()
    conf_exp = datetime.now(timezone.utc) - timedelta(minutes=1)  # expired!
    conn.execute.return_value.fetchone.side_effect = [
        member(),
        branch_row(),
        {
            "id": CLAIM_ID,
            "branch_id": BRANCH_ID,
            "status": "redeemed_pending",
            "gateway_id": GATEWAY_ID,
            "confirmation_expires_at": conf_exp,
            "replace_gateway_id": None,
        },
    ]
    monkeypatch.setattr(gateways, "_database", mock_db(conn))

    payload = gateways.GatewayClaimConfirm(gateway_id=GATEWAY_ID)
    with pytest.raises(HTTPException) as exc:
        gateways.confirm_gateway_claim(BRANCH_ID, CLAIM_ID, payload, {"id": USER_ID})
    assert exc.value.status_code == 410


# ==========================================
# Edge Claim & Status Tests
# ==========================================

def test_edge_redeem_claim_success(monkeypatch):
    conn = MagicMock()
    exp = datetime.now(timezone.utc) + timedelta(minutes=9)
    conn.execute.return_value.fetchone.side_effect = [
        {
            "id": CLAIM_ID,
            "organization_id": ORG_ID,
            "branch_id": BRANCH_ID,
            "status": "issued",
            "failed_attempts": 0,
            "expires_at": exp,
            "code_hash": "dummyhash",
        },
        None,  # existing gateway check
    ]
    monkeypatch.setattr(edge, "_database", mock_db(conn))

    payload = edge.EdgeClaimRequest(
        code="ABCD-EFGH-JKLM",
        gateway_id=GATEWAY_ID,
        credential="secret_token_12345678901234567890123456789012",
    )
    result = edge.redeem_pairing_claim(payload)

    assert result["status"] == "awaiting_confirmation"
    assert result["verification_fingerprint"].startswith("SPIN-")
    assert result["gateway_id"] == GATEWAY_ID


def test_edge_redeem_claim_idempotent_retry(monkeypatch):
    conn = MagicMock()
    exp = datetime.now(timezone.utc) + timedelta(minutes=8)
    conn.execute.return_value.fetchone.side_effect = [
        {
            "id": CLAIM_ID,
            "organization_id": ORG_ID,
            "branch_id": BRANCH_ID,
            "status": "redeemed_pending",
            "gateway_id": GATEWAY_ID,
            "verification_fingerprint": "SPIN-89AB",
            "confirmation_expires_at": exp,
        },
        {"credential_verifier": edge._hash_token("secret_token_12345678901234567890123456789012")},
    ]
    monkeypatch.setattr(edge, "_database", mock_db(conn))

    payload = edge.EdgeClaimRequest(
        code="ABCD-EFGH-JKLM",
        gateway_id=GATEWAY_ID,
        credential="secret_token_12345678901234567890123456789012",
    )
    result = edge.redeem_pairing_claim(payload)
    assert result["verification_fingerprint"] == "SPIN-89AB"
    assert result["status"] == "awaiting_confirmation"


def test_edge_redeem_claim_invalid_code(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = None  # not found
    monkeypatch.setattr(edge, "_database", mock_db(conn))

    payload = edge.EdgeClaimRequest(
        code="INVL-CODE-1234",
        gateway_id=GATEWAY_ID,
        credential="secret_token_12345678901234567890123456789012",
    )
    with pytest.raises(HTTPException) as exc:
        edge.redeem_pairing_claim(payload)
    assert exc.value.status_code == 404


def test_edge_claim_rate_limit_is_database_backed(monkeypatch):
    from fastapi import Request
    from fastapi.exceptions import HTTPException

    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = {"attempts": 11}
    monkeypatch.setattr(edge, "_database", mock_db(conn))
    request = Request({"type": "http", "client": ("192.0.2.10", 10000),
                       "headers": [], "method": "POST", "path": "/edge/claim"})
    with pytest.raises(HTTPException) as exc:
        edge._limit_claim_attempts(request)
    assert exc.value.status_code == 429
    assert "gateway_claim_attempts" in conn.execute.call_args.args[0]


# ==========================================
# Device Discovery & Approval Tests
# ==========================================

# ==========================================
# Telemetry Batch Synchronization Tests
# ==========================================

def test_edge_sync_idempotent_duplicate_acknowledged(monkeypatch):
    conn = MagicMock()
    gw = {
        "id": GATEWAY_ID,
        "organization_id": ORG_ID,
        "branch_id": BRANCH_ID,
        "status": "active",
        "config_revision": 2,
    }
    approved_devices = [
        {"id": DEVICE_ID, "source_id": "ESP32-NODE-01", "source_kind": "physical"},
    ]
    conn.execute.return_value.fetchall.return_value = approved_devices
    # Insert reports a conflict; lookup returns the already committed record.
    conn.execute.return_value.fetchone.side_effect = [
        None, {"source_id": "ESP32-NODE-01", "payload": {"lpg_weight_kg": 12.5}},
    ]
    monkeypatch.setattr(edge, "_database", mock_db(conn))

    rec = edge.EdgeTelemetryRecord(
        record_id=uuid4(),
        edge_id=105,
        source_id="ESP32-NODE-01",
        gateway_receipt_at=datetime.now(timezone.utc),
        payload={"lpg_weight_kg": 12.5},
    )
    batch = edge.EdgeSyncBatch(
        gateway_id=GATEWAY_ID,
        batch_id=uuid4(),
        records=[rec],
    )

    result = edge.sync_telemetry_batch(batch, gw)
    assert 105 in result["accepted_ids"]
    # Insert is conflict-safe and cannot overwrite the existing observation.
    insert_calls = [c for c in conn.execute.call_args_list if "insert into public.telemetry_observations" in c.args[0]]
    assert len(insert_calls) == 1
    assert "on conflict (gateway_id, record_id) do nothing" in insert_calls[0].args[0]


def test_edge_sync_rejects_conflicting_record_identity(monkeypatch):
    conn = MagicMock()
    gw = {"id": GATEWAY_ID, "organization_id": ORG_ID, "branch_id": BRANCH_ID,
          "status": "active", "config_revision": 2}
    conn.execute.return_value.fetchall.return_value = [
        {"id": DEVICE_ID, "source_id": "ESP32-NODE-01", "source_kind": "physical"}
    ]
    conn.execute.return_value.fetchone.side_effect = [
        None, {"source_id": "ESP32-NODE-01", "payload": {"voltage": 0.1}},
    ]
    monkeypatch.setattr(edge, "_database", mock_db(conn))
    record = edge.EdgeTelemetryRecord(
        record_id=uuid4(), edge_id=106, source_id="ESP32-NODE-01",
        source_kind="vendor", gateway_receipt_at=datetime.now(timezone.utc),
        payload={"voltage": 2.0},
    )
    result = edge.sync_telemetry_batch(
        edge.EdgeSyncBatch(gateway_id=GATEWAY_ID, batch_id=uuid4(), records=[record]), gw
    )
    assert result["accepted_ids"] == []
    assert result["rejected"][0]["reason"] == "Conflicting record identity"
    insert_call = next(call for call in conn.execute.call_args_list
                       if "insert into public.telemetry_observations" in call.args[0])
    assert "physical" in insert_call.args[1]


def test_edge_sync_updates_lpg_latest_with_effective_timestamp(monkeypatch):
    conn = MagicMock()
    gw = {"id": GATEWAY_ID, "organization_id": ORG_ID, "branch_id": BRANCH_ID,
          "status": "active", "config_revision": 2}
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": DEVICE_ID,
            "source_id": "ESP32-NODE-01",
            "source_kind": "physical",
            "device_type": "lpg_edge_node",
            "label": "LPG 01",
            "status": "active",
        }
    ]
    conn.execute.return_value.fetchone.return_value = {"id": 1}
    monkeypatch.setattr(edge, "_database", mock_db(conn))

    now = datetime.now(timezone.utc)
    older = edge.EdgeTelemetryRecord(
        record_id=uuid4(),
        edge_id=101,
        source_id="ESP32-NODE-01",
        gateway_receipt_at=now - timedelta(seconds=30),
        source_recorded_at=now - timedelta(seconds=30),
        payload={"lpg_weight_kg": 10.0},
        quality={"source_time_quality": "device_reported"},
    )
    newer = edge.EdgeTelemetryRecord(
        record_id=uuid4(),
        edge_id=102,
        source_id="ESP32-NODE-01",
        gateway_receipt_at=now - timedelta(seconds=5),
        source_recorded_at=now - timedelta(seconds=5),
        payload={"lpg_weight_kg": 9.8},
        quality={"source_time_quality": "device_reported"},
    )
    batch = edge.EdgeSyncBatch(
        gateway_id=GATEWAY_ID,
        batch_id=uuid4(),
        records=[newer, older],
    )
    res = edge.sync_telemetry_batch(batch, gw)
    assert res["accepted_ids"] == [102, 101]
    lpg_calls = [c for c in conn.execute.call_args_list if "insert into public.lpg_latest" in c.args[0]]
    assert len(lpg_calls) == 1
    assert lpg_calls[0].args[1][4] == newer.record_id
    assert "on conflict (device_id) do update" in lpg_calls[0].args[0]


def test_edge_lpg_presence_upserts_lpg_latest_without_history_rows(monkeypatch):
    conn = MagicMock()
    gw = {"id": GATEWAY_ID, "organization_id": ORG_ID, "branch_id": BRANCH_ID,
          "status": "active", "config_revision": 4}
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": DEVICE_ID,
            "source_id": "ESP32-NODE-01",
            "source_kind": "physical",
            "device_type": "lpg_edge_node",
            "label": "LPG 01",
            "status": "active",
        }
    ]
    monkeypatch.setattr(edge, "_database", mock_db(conn))

    now = datetime.now(timezone.utc)
    batch = edge.EdgeLpgPresenceBatch(
        gateway_id=GATEWAY_ID,
        nodes=[
            edge.EdgeLpgPresenceItem(
                record_id=uuid4(),
                source_id="ESP32-NODE-01",
                gateway_receipt_at=now,
                payload={"gross_weight_kg": 25.0, "lpg_percent": 70.0, "voltage": 0.45},
                quality={"operating_mode": "online", "gas_condition": "normal", "recent_samples": [{"gross_weight_kg": 25.0, "sample_at": now.isoformat(), "weight_valid": True}]},
            ),
            edge.EdgeLpgPresenceItem(
                record_id=uuid4(),
                source_id="UNKNOWN-LPG",
                gateway_receipt_at=now,
                payload={"gross_weight_kg": 10.0},
                quality={},
            ),
        ],
    )

    res = edge.sync_lpg_presence_batch(batch, gw)
    assert res["accepted_source_ids"] == ["ESP32-NODE-01"]
    assert res["rejected"][0]["source_id"] == "UNKNOWN-LPG"
    sql_calls = [c.args[0] for c in conn.execute.call_args_list]
    assert not any("telemetry_observations" in sql for sql in sql_calls)
    assert any("insert into public.lpg_latest" in sql for sql in sql_calls)


def test_edge_sync_skips_machine_telemetry_observations_and_throttles_heartbeat(monkeypatch):
    conn = MagicMock()
    gw = {"id": GATEWAY_ID, "organization_id": ORG_ID, "branch_id": BRANCH_ID,
          "status": "active", "config_revision": 2}
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": DEVICE_ID,
            "source_id": "washer-sim-01",
            "source_kind": "simulated",
            "device_type": "washer",
            "label": "Washer 01",
            "status": "active",
        }
    ]
    monkeypatch.setattr(edge, "_database", mock_db(conn))

    rec = edge.EdgeTelemetryRecord(
        record_id=uuid4(),
        edge_id=201,
        source_id="washer-sim-01",
        gateway_receipt_at=datetime.now(timezone.utc),
        payload={"state": "running", "remaining_seconds": 900},
    )
    res = edge.sync_telemetry_batch(
        edge.EdgeSyncBatch(gateway_id=GATEWAY_ID, batch_id=uuid4(), records=[rec]),
        gw,
    )
    assert res["accepted_ids"] == [201]
    sql_calls = [c.args[0] for c in conn.execute.call_args_list]
    assert not any("insert into public.telemetry_observations" in sql for sql in sql_calls)
    assert any("interval '15 seconds'" in sql for sql in sql_calls)


def test_edge_poll_consolidates_commands_and_elides_unchanged_alert_settings(monkeypatch):
    import lpg_operations
    import machine_operations
    import push_notifications

    conn = MagicMock()
    gw = {"id": GATEWAY_ID, "organization_id": ORG_ID, "branch_id": BRANCH_ID,
          "status": "active", "config_revision": 3}
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=45)
    issued_at = datetime.now(timezone.utc)
    m_cmd_id = uuid4()
    l_cmd_id = uuid4()
    conn.execute.return_value.fetchall.side_effect = [
        [{"id": m_cmd_id, "action": "start", "arguments": {"program_id": "quick"}, "expires_at": expires_at, "source_id": "washer-01", "demo_request_id": None, "demo_confirmed_at": None}],
        [{"id": l_cmd_id, "source_id": "lpg-01", "action": "test_buzzer", "arguments": {"mode": "chirp"}, "issued_at": issued_at, "expires_at": expires_at}],
    ]
    cached_alerts = {"gas_warn_ppm": 20.0, "gas_crit_ppm": 80.0, "low_lpg_warn_kg": 3.0, "low_lpg_crit_kg": 1.5}
    monkeypatch.setattr(edge, "_database", mock_db(conn))
    monkeypatch.setattr(machine_operations, "maybe_expire_machine_commands", lambda _c, _g: None)
    monkeypatch.setattr(lpg_operations, "maybe_expire_lpg_commands", lambda _c, _g: None)
    monkeypatch.setattr(lpg_operations, "get_cached_branch_lpg_alert_settings", lambda _c, _b, _o=None: (cached_alerts, "digest-1"))
    monkeypatch.setattr(push_notifications, "dispatch_post_commit_async", lambda **_kw: None)

    res1 = edge.poll_edge_commands(edge.EdgePollRequest(), gw)
    assert len(res1["machine_commands"]) == 1
    assert len(res1["lpg_commands"]) == 1
    assert res1["alert_settings_digest"] == "digest-1"
    assert res1["alert_settings"] == cached_alerts

    # Matching digest omits alert_settings body
    conn.execute.return_value.fetchall.side_effect = [[], []]
    res2 = edge.poll_edge_commands(edge.EdgePollRequest(alert_settings_digest="digest-1"), gw)
    assert res2["machine_commands"] == []
    assert res2["lpg_commands"] == []
    assert res2["alert_settings"] is None


def test_edge_config_includes_maintenance_devices(monkeypatch):
    conn = MagicMock()
    gw = {"id": GATEWAY_ID, "organization_id": ORG_ID, "branch_id": BRANCH_ID,
          "status": "active", "config_revision": 5}
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": DEVICE_ID,
            "source_id": "lpg-node-01",
            "device_type": "lpg_edge_node",
            "source_kind": "physical",
            "label": "Tank 1",
            "status": "maintenance",
            "capacity_kg": 14.0,
            "capabilities": {},
        }
    ]
    monkeypatch.setattr(edge, "_database", mock_db(conn))
    res = edge.get_gateway_configuration(gw)
    assert len(res["devices"]) == 1
    assert res["devices"][0]["status"] == "maintenance"
    select_sql = [c.args[0] for c in conn.execute.call_args_list if "from public.devices" in c.args[0]][0]
    assert "status in ('active', 'maintenance')" in select_sql


def test_edge_devices_sync_inserts_new_preserves_existing_and_retires_replaced_gateway(monkeypatch):
    conn = MagicMock()
    gw = {"id": GATEWAY_ID, "organization_id": ORG_ID, "branch_id": BRANCH_ID,
          "status": "active", "config_revision": 2}
    old_gw_id = uuid4()
    old_dev_id = uuid4()
    existing_maint_id = uuid4()
    new_dev_id = uuid4()
    owner_id = uuid4()

    def _exec_side_effect(sql, params=None):
        cursor = MagicMock()
        low = " ".join(sql.lower().split())
        if "from public.gateway_claims" in low:
            cursor.fetchone.return_value = {"confirmed_by": owner_id}
        elif "from public.devices d join public.gateways g" in low:
            src = params[1]
            if src == "washer-maint":
                cursor.fetchone.return_value = {
                    "id": existing_maint_id,
                    "gateway_id": GATEWAY_ID,
                    "source_id": "washer-maint",
                    "device_type": "washer",
                    "source_kind": "simulated",
                    "label": "Cloud Edited Label",
                    "status": "maintenance",
                    "capacity_kg": 12.0,
                    "capabilities": {"image_url": "https://cdn/img.jpg"},
                    "gateway_status": "active",
                }
            elif src == "lpg-replaced":
                cursor.fetchone.return_value = {
                    "id": old_dev_id,
                    "gateway_id": old_gw_id,
                    "source_id": "lpg-replaced",
                    "device_type": "lpg_edge_node",
                    "source_kind": "physical",
                    "label": "Old Tank",
                    "status": "active",
                    "capacity_kg": 14.0,
                    "capabilities": {},
                    "gateway_status": "replaced",
                }
            else:
                cursor.fetchone.return_value = None
        elif "insert into public.devices" in low:
            cursor.fetchone.return_value = {
                "id": new_dev_id,
                "source_id": params[3],
                "device_type": params[4],
                "source_kind": params[5],
                "label": params[6],
                "status": "active",
                "capacity_kg": params[7],
                "capabilities": {},
            }
        elif "set config_revision = config_revision + 1" in low:
            cursor.fetchone.return_value = {"config_revision": 3}
        else:
            cursor.fetchone.return_value = None
        return cursor

    conn.execute.side_effect = _exec_side_effect
    monkeypatch.setattr(edge, "_database", mock_db(conn))

    req = edge.EdgeDevicesSyncRequest(
        devices=[
            edge.EdgeCommissionedDevice(
                source_id="washer-maint",
                device_type="washer",
                source_kind="simulated",
                label="Pi Local Label Should Not Clobber",
                capacity_kg=10.0,
            ),
            edge.EdgeCommissionedDevice(
                source_id="lpg-replaced",
                device_type="lpg_edge_node",
                source_kind="physical",
                label="Tank 1 New Pi",
                capacity_kg=14.0,
            ),
        ]
    )
    res = edge.sync_local_commissioned_devices(req, gw)
    assert res["rejected"] == []
    assert res["config_revision"] == 3
    by_src = {d["source_id"]: d for d in res["devices"]}
    assert by_src["washer-maint"]["label"] == "Cloud Edited Label"
    assert by_src["washer-maint"]["status"] == "maintenance"
    assert by_src["washer-maint"]["capabilities"] == {"image_url": "https://cdn/img.jpg"}
    assert by_src["lpg-replaced"]["cloud_device_id"] == str(new_dev_id)
    retired_calls = [
        c for c in conn.execute.call_args_list
        if "set status='retired'" in c.args[0].lower() and c.args[1] == (old_dev_id,)
    ]
    assert len(retired_calls) == 1


def test_list_branch_devices_and_dismiss_discovery(monkeypatch):
    conn = MagicMock()
    now = datetime.now(timezone.utc)
    conn.execute.return_value.fetchall.return_value = [
        {
            "id": DEVICE_ID,
            "gateway_id": GATEWAY_ID,
            "gateway_status": "active",
            "source_id": "washer-sim-01",
            "device_type": "washer",
            "source_kind": "simulated",
            "label": "Washer 01",
            "status": "active",
            "capacity_kg": 10.0,
            "approved_at": now,
            "updated_at": now,
        }
    ]
    monkeypatch.setattr(gateways, "_database", mock_db(conn))
    monkeypatch.setattr(gateways, "_assert_branch_access", lambda *a, **kw: ({"organization_id": ORG_ID}, {"id": BRANCH_ID}))

    owner_id = uuid4()
    listed = gateways.list_branch_devices(BRANCH_ID, {"id": owner_id})
    assert len(listed["devices"]) == 1
    assert listed["devices"][0]["source_id"] == "washer-sim-01"

    conn.execute.return_value.fetchone.return_value = {"id": uuid4()}
    dismissed = gateways.dismiss_device_discovery(BRANCH_ID, uuid4(), {"id": owner_id})
    assert "dismissed" in dismissed["message"].lower()


def test_revoke_gateway_retires_devices_fails_pending_commands_and_is_idempotent(monkeypatch):
    conn = MagicMock()
    owner_id = uuid4()

    def _exec(sql, params=None):
        cursor = MagicMock()
        low = " ".join(sql.lower().split())
        if "from public.gateways where id=%s and branch_id=%s" in low:
            cursor.fetchone.return_value = {"id": GATEWAY_ID, "status": "active"}
        else:
            cursor.fetchone.return_value = None
        return cursor

    conn.execute.side_effect = _exec
    monkeypatch.setattr(gateways, "_database", mock_db(conn))
    monkeypatch.setattr(gateways, "_assert_branch_access", lambda *a, **kw: ({"organization_id": ORG_ID}, {"id": BRANCH_ID}))

    res = gateways.revoke_gateway(BRANCH_ID, GATEWAY_ID, {"id": owner_id})
    assert res == {"message": "Gateway revoked."}

    sqls = [" ".join(c.args[0].lower().split()) for c in conn.execute.call_args_list]
    assert any("update public.gateways set status='revoked'" in s for s in sqls)
    assert any("update public.machine_commands set status='failed'" in s for s in sqls)
    assert any("update public.lpg_commands set status='failed'" in s for s in sqls)
    assert any("update public.lpg_maintenance_sessions set status='cancelled'" in s for s in sqls)
    assert any("update public.devices set status='retired'" in s for s in sqls)
    assert not any("delete from public.devices" in s or "delete from public.telemetry_observations" in s for s in sqls)

    # Idempotent repeat revoke does not overwrite revoked_at
    conn.execute.reset_mock()
    conn.execute.side_effect = lambda sql, params=None: MagicMock(
        fetchone=MagicMock(return_value={"id": GATEWAY_ID, "status": "revoked"})
    )
    res_again = gateways.revoke_gateway(BRANCH_ID, GATEWAY_ID, {"id": owner_id})
    assert res_again.get("already_revoked") is True
    assert len(conn.execute.call_args_list) == 1

    # Already-replaced gateway returns 409
    conn.execute.side_effect = lambda sql, params=None: MagicMock(
        fetchone=MagicMock(return_value={"id": GATEWAY_ID, "status": "replaced"})
    )
    with pytest.raises(HTTPException) as exc:
        gateways.revoke_gateway(BRANCH_ID, GATEWAY_ID, {"id": owner_id})
    assert exc.value.status_code == 409


def test_edge_devices_sync_inherits_capabilities_from_prior_retired_device_on_same_branch(monkeypatch):
    conn = MagicMock()
    gw = {"id": GATEWAY_ID, "organization_id": ORG_ID, "branch_id": BRANCH_ID,
          "status": "active", "config_revision": 1}
    owner_id = uuid4()
    new_dev_id = uuid4()
    captured_caps = []

    def _exec(sql, params=None):
        cursor = MagicMock()
        low = " ".join(sql.lower().split())
        if "from public.gateway_claims" in low:
            cursor.fetchone.return_value = {"confirmed_by": owner_id}
        elif "from public.devices d join public.gateways g" in low:
            cursor.fetchone.return_value = None
        elif "select capabilities from public.devices" in low and "status='retired'" in low:
            cursor.fetchone.return_value = {"capabilities": {"image_url": "https://cdn/washer1.jpg"}}
        elif "insert into public.devices" in low:
            captured_caps.append(params[8].obj)
            cursor.fetchone.return_value = {
                "id": new_dev_id,
                "source_id": params[3],
                "device_type": params[4],
                "source_kind": params[5],
                "label": params[6],
                "status": "active",
                "capacity_kg": params[7],
                "capabilities": params[8].obj,
            }
        elif "set config_revision = config_revision + 1" in low:
            cursor.fetchone.return_value = {"config_revision": 2}
        else:
            cursor.fetchone.return_value = None
        return cursor

    conn.execute.side_effect = _exec
    monkeypatch.setattr(edge, "_database", mock_db(conn))

    res = edge.sync_local_commissioned_devices(
        edge.EdgeDevicesSyncRequest(
            devices=[
                edge.EdgeCommissionedDevice(
                    source_id="washer-sim-01",
                    device_type="washer",
                    source_kind="simulated",
                    label="Washer 01",
                    capacity_kg=10.0,
                )
            ]
        ),
        gw,
    )
    assert captured_caps == [{"image_url": "https://cdn/washer1.jpg"}]
    assert res["devices"][0]["capabilities"] == {"image_url": "https://cdn/washer1.jpg"}
