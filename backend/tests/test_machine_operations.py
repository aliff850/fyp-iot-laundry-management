"""Focused machine command and current-state boundary checks."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException

import machine_operations as machines


GATEWAY = UUID("66666666-6666-6666-6666-666666666666")
BRANCH = UUID("44444444-4444-4444-4444-444444444444")
ORG = UUID("33333333-3333-3333-3333-333333333333")
DEVICE = UUID("88888888-8888-8888-8888-888888888888")


def mock_db(conn):
    @contextmanager
    def db(**_kwargs):
        yield conn
    return db


def test_edge_state_rejects_stale_and_does_not_write(monkeypatch):
    conn = MagicMock()
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    body = machines.EdgeMachineState(source_id="washer-sim-01", boot_id="boot-1",
        sequence=1, gateway_seen_at=datetime.now(timezone.utc) - timedelta(minutes=2),
        state={"state": "idle", "simulation": True})
    with pytest.raises(HTTPException) as error:
        machines.upload_machine_state(body, {"id": GATEWAY, "status": "active"})
    assert error.value.status_code == 422
    conn.execute.assert_not_called()


def test_edge_state_derives_attribution_from_approved_device(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = {
        "id": DEVICE, "gateway_id": GATEWAY, "branch_id": BRANCH,
        "organization_id": ORG,
    }
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    body = machines.EdgeMachineState(source_id="washer-sim-01", boot_id="boot-1",
        sequence=2, gateway_seen_at=datetime.now(timezone.utc),
        state={"state": "running", "simulation": True})
    assert machines.upload_machine_state(body, {"id": GATEWAY, "status": "active"}) == {"accepted": True}
    assert conn.execute.call_args_list[0].args[1] == (GATEWAY, "washer-sim-01")
    assert DEVICE in conn.execute.call_args_list[1].args[1]


def test_manager_cannot_send_when_branch_closed(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = {"service_status": "closed"}
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    monkeypatch.setattr(machines, "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "branch_manager"}, {}))
    body = machines.OperatorMachineCommand(request_id=uuid4(), action="start")
    with pytest.raises(HTTPException) as error:
        machines.create_machine_command(BRANCH, "washer-sim-01", body, {"id": uuid4()})
    assert error.value.status_code == 409
    assert not any("insert into public.machine_commands" in call.args[0] for call in conn.execute.call_args_list)


def test_dryer_rejects_wash_fields_and_accepts_dry_only_settings(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        {"service_status": "open"},
        {"id": DEVICE, "gateway_id": GATEWAY, "device_type": "dryer"},
        None,
        None,
        {
            "state_payload": {"state": "idle", "programs": {"quick": {"duration_seconds": 30}}},
            "cloud_seen_at": datetime.now(timezone.utc),
        },
    ]
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    monkeypatch.setattr(machines, "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "owner"}, {}))
    bad_body = machines.OperatorMachineCommand(request_id=uuid4(), action="set_settings",
        arguments={
            "program_id": "quick",
            "price_myr": "4.00",
            "duration_seconds": 30,
            "target_temperature_c": 55,
            "water_level": "medium",
            "spin_rpm": 800,
        })
    with pytest.raises(HTTPException) as error:
        machines.create_machine_command(BRANCH, "dryer-sim-01", bad_body, {"id": uuid4()})
    assert error.value.status_code == 422
    assert not any("insert into public.machine_commands" in call.args[0] for call in conn.execute.call_args_list)

    req_ok = uuid4()
    expected_dryer_args = {
        "program_id": "quick",
        "price_myr": "5.00",
        "duration_seconds": 45,
        "target_temperature_c": 60,
        "water_level": None,
        "spin_rpm": None,
    }
    conn.execute.return_value.fetchone.side_effect = [
        {"service_status": "open"},
        {"id": DEVICE, "gateway_id": GATEWAY, "device_type": "dryer"},
        None,
        None,
        {
            "state_payload": {"state": "idle", "programs": {"quick": {"duration_seconds": 30}}},
            "cloud_seen_at": datetime.now(timezone.utc),
        },
        {"status": "queued", "action": "set_settings", "arguments": expected_dryer_args, "device_id": DEVICE},
    ]
    ok_body = machines.OperatorMachineCommand(request_id=req_ok, action="set_settings",
        arguments={
            "program_id": "quick",
            "price_myr": "5.00",
            "duration_seconds": 45,
            "target_temperature_c": 60,
        })
    res = machines.create_machine_command(BRANCH, "dryer-sim-01", ok_body, {"id": uuid4()})
    assert res == {"command_id": str(req_ok), "status": "queued"}
    insert_call = next(c for c in conn.execute.call_args_list if "insert into public.machine_commands" in c.args[0])
    saved_args = insert_call.args[1][6].obj
    assert saved_args == expected_dryer_args


def test_custom_program_creation_and_deletion_boundaries(monkeypatch):
    conn = MagicMock()
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    monkeypatch.setattr(machines, "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "owner"}, {}))

    custom_id = "p_abcdef012345"
    req_create = uuid4()
    expected_create_args = {
        "program_id": custom_id,
        "create": True,
        "name": "EcoWash",
        "price_myr": "4.50",
        "duration_seconds": 40,
        "target_temperature_c": 35,
        "water_level": "low",
        "spin_rpm": 800,
    }
    conn.execute.return_value.fetchone.side_effect = [
        {"service_status": "open"},
        {"id": DEVICE, "gateway_id": GATEWAY, "device_type": "washer_dryer"},
        None,
        None,
        {
            "state_payload": {
                "state": "idle",
                "programs": {"quick": {"duration_seconds": 30}, "standard": {"duration_seconds": 60}},
            },
            "cloud_seen_at": datetime.now(timezone.utc),
        },
        {"status": "queued", "action": "set_settings", "arguments": expected_create_args, "device_id": DEVICE},
    ]
    create_body = machines.OperatorMachineCommand(
        request_id=req_create,
        action="set_settings",
        arguments={
            "program_id": custom_id,
            "create": True,
            "name": "EcoWash",
            "price_myr": "4.50",
            "duration_seconds": 40,
            "target_temperature_c": 35,
            "water_level": "low",
            "spin_rpm": 800,
        },
    )
    res_create = machines.create_machine_command(BRANCH, "combo-sim-01", create_body, {"id": uuid4()})
    assert res_create == {"command_id": str(req_create), "status": "queued"}

    # Reject deleting built-in quick/standard programs
    conn.execute.return_value.fetchone.side_effect = [
        {"service_status": "open"},
        {"id": DEVICE, "gateway_id": GATEWAY, "device_type": "washer"},
        None,
        None,
        {
            "state_payload": {"state": "idle", "programs": {"quick": {}, custom_id: {"name": "EcoWash"}}},
            "cloud_seen_at": datetime.now(timezone.utc),
        },
    ]
    with pytest.raises(HTTPException) as del_builtin:
        machines.create_machine_command(
            BRANCH,
            "washer-sim-01",
            machines.OperatorMachineCommand(
                request_id=uuid4(),
                action="delete_program",
                arguments={"program_id": "quick"},
            ),
            {"id": uuid4()},
        )
    assert del_builtin.value.status_code == 422

    # Allow deleting custom program
    req_del = uuid4()
    conn.execute.return_value.fetchone.side_effect = [
        {"service_status": "open"},
        {"id": DEVICE, "gateway_id": GATEWAY, "device_type": "washer"},
        None,
        None,
        {
            "state_payload": {"state": "idle", "programs": {"quick": {}, custom_id: {"name": "EcoWash"}}},
            "cloud_seen_at": datetime.now(timezone.utc),
        },
        {"status": "queued", "action": "delete_program", "arguments": {"program_id": custom_id}, "device_id": DEVICE},
    ]
    res_del = machines.create_machine_command(
        BRANCH,
        "washer-sim-01",
        machines.OperatorMachineCommand(
            request_id=req_del,
            action="delete_program",
            arguments={"program_id": custom_id},
        ),
        {"id": uuid4()},
    )
    assert res_del == {"command_id": str(req_del), "status": "queued"}


def test_cycle_batch_rejects_inconsistent_running_time_without_writing(monkeypatch):
    conn = MagicMock()
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    body = machines.EdgeCycleBatch(cycles=[machines.EdgeCycle(
        cycle_id=uuid4(), source_id="washer-sim-01", program_id="quick",
        price_myr="4.00", target_seconds=30, running_seconds=20,
        outcome="completed", started_at=datetime.now(timezone.utc) - timedelta(seconds=30),
        finished_at=datetime.now(timezone.utc),
        daily_runtime=[machines.CycleDay(local_date=datetime.now(timezone.utc).date(),
                                         running_seconds=19)],
    )])
    result = machines.upload_machine_cycles(body, {"id": GATEWAY, "status": "active"})
    assert result["accepted_cycle_ids"] == []
    assert result["rejected"][0]["reason"] == "Invalid cycle timing or allocation"
    conn.execute.assert_not_called()


def test_statistics_requires_financially_authorized_membership(monkeypatch):
    conn = MagicMock()
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    def deny(_conn, _user_id, _branch_id, roles):
        assert roles == ("owner", "branch_manager")
        raise HTTPException(403, "Not permitted")
    monkeypatch.setattr(machines, "_authorize_branch_access", deny)
    with pytest.raises(HTTPException) as error:
        machines.machine_statistics(BRANCH, "washer-sim-01", "week", {"id": uuid4()})
    assert error.value.status_code == 403
    conn.execute.assert_not_called()


def test_edge_state_accepts_maintenance_state(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = {
        "id": DEVICE,
        "gateway_id": GATEWAY,
        "branch_id": BRANCH,
        "organization_id": ORG,
    }
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    body = machines.EdgeMachineState(
        source_id="washer-sim-01",
        boot_id="boot-1",
        sequence=3,
        gateway_seen_at=datetime.now(timezone.utc),
        state={"state": "maintenance", "fault_code": "E01", "simulation": True},
    )
    assert machines.upload_machine_state(body, {"id": GATEWAY, "status": "active"}) == {"accepted": True}


def test_machine_maintenance_can_test_cycles_and_service_but_cannot_edit_settings(monkeypatch):
    conn = MagicMock()
    seen_role_tuples = []

    def fake_authorize(_conn, _user_id, _branch_id, roles):
        seen_role_tuples.append(roles)
        if "machine_maintenance" not in roles:
            raise HTTPException(403, "Insufficient permissions")
        return {"organization_id": ORG, "role": "machine_maintenance"}, {}

    monkeypatch.setattr(machines, "_database", mock_db(conn))
    monkeypatch.setattr(machines, "_authorize_branch_access", fake_authorize)

    # Disallowed pricing/program settings mutation for machine_maintenance specialist
    with pytest.raises(HTTPException) as settings_err:
        machines.create_machine_command(
            BRANCH,
            "washer-sim-01",
            machines.OperatorMachineCommand(request_id=uuid4(), action="set_settings"),
            {"id": uuid4()},
        )
    assert settings_err.value.status_code == 403

    # Allowed remote test start from idle for machine_maintenance
    req_start = uuid4()
    conn.execute.return_value.fetchone.side_effect = [
        {"service_status": "open"},
        {"id": DEVICE, "gateway_id": GATEWAY, "device_type": "washer"},
        None,
        None,
        {
            "state_payload": {"state": "idle", "programs": {"standard": {"duration_seconds": 1800}}},
            "cloud_seen_at": datetime.now(timezone.utc),
        },
        {
            "status": "queued",
            "action": "start",
            "arguments": {
                "program_id": "standard",
                "settings_hash": machines.hashlib.sha256(b'{"duration_seconds":1800}').hexdigest(),
            },
            "device_id": DEVICE,
        },
    ]
    res_start = machines.create_machine_command(
        BRANCH,
        "washer-sim-01",
        machines.OperatorMachineCommand(
            request_id=req_start,
            action="start",
            arguments={"program_id": "standard"},
        ),
        {"id": uuid4()},
    )
    assert res_start == {"command_id": str(req_start), "status": "queued"}

    # Allowed start_maintenance from idle
    req_maint = uuid4()
    conn.execute.return_value.fetchone.side_effect = [
        {"service_status": "open"},
        {"id": DEVICE, "gateway_id": GATEWAY, "device_type": "washer"},
        None,
        None,
        {"state_payload": {"state": "idle"}, "cloud_seen_at": datetime.now(timezone.utc)},
        {"status": "queued", "action": "start_maintenance", "arguments": {}, "device_id": DEVICE},
    ]
    res_maint = machines.create_machine_command(
        BRANCH,
        "washer-sim-01",
        machines.OperatorMachineCommand(request_id=req_maint, action="start_maintenance"),
        {"id": uuid4()},
    )
    assert res_maint == {"command_id": str(req_maint), "status": "queued"}

    # Allowed clear_fault from maintenance
    req_clear = uuid4()
    conn.execute.return_value.fetchone.side_effect = [
        {"service_status": "open"},
        {"id": DEVICE, "gateway_id": GATEWAY, "device_type": "washer"},
        None,
        None,
        {"state_payload": {"state": "maintenance"}, "cloud_seen_at": datetime.now(timezone.utc)},
        {"status": "queued", "action": "clear_fault", "arguments": {}, "device_id": DEVICE},
    ]
    res_clear = machines.create_machine_command(
        BRANCH,
        "washer-sim-01",
        machines.OperatorMachineCommand(request_id=req_clear, action="clear_fault"),
        {"id": uuid4()},
    )
    assert res_clear == {"command_id": str(req_clear), "status": "queued"}
    assert seen_role_tuples == [
        ("owner", "branch_manager"),
        ("owner", "branch_manager", "machine_maintenance"),
        ("owner", "branch_manager", "machine_maintenance"),
        ("owner", "branch_manager", "machine_maintenance"),
    ]


def test_list_machine_state_includes_lifetime_usage_without_financial_fields(monkeypatch):
    conn = MagicMock()
    now = datetime.now(timezone.utc)
    conn.execute.return_value.fetchall.return_value = [
        {
            "source_id": "washer-sim-01",
            "device_type": "washer",
            "source_kind": "simulated",
            "label": "Washer 01",
            "capacity_kg": 15,
            "state_payload": {
                "state": "idle",
                "settings": {"price_myr": "6.00", "duration_seconds": 35},
                "programs": {"standard": {"price_myr": "6.00", "duration_seconds": 35}},
            },
            "cloud_seen_at": now,
            "gateway_seen_at": now,
            "active_incident_id": None,
            "active_incidents_count": 0,
            "completed_cycles": 41,
            "total_running_seconds": 1441,
        }
    ]
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    monkeypatch.setattr(
        machines,
        "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "machine_maintenance"}, {}),
    )

    result = machines.list_machine_state(BRANCH, {"id": uuid4()})
    assert len(result["machines"]) == 1
    machine = result["machines"][0]
    assert machine["usage"] == {
        "completed_cycles": 41,
        "total_running_seconds": 1441,
        "total_running_minutes": 24.0,
    }
    assert "price_myr" not in (machine["data"]["settings"] or {})


def test_upload_and_delete_machine_image_uses_devices_capabilities(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        {"id": DEVICE},
        {"id": DEVICE, "capabilities": {"supports_wash": True, "image_path": "old/path.png"}},
    ]
    monkeypatch.setattr(machines, "_database", mock_db(conn))
    monkeypatch.setattr(machines, "_configuration", lambda: ("https://example.supabase.co", "anon", "db"))
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "test-secret")
    monkeypatch.setattr(
        machines,
        "_authorize_branch_access",
        lambda *_args: ({"organization_id": ORG, "role": "machine_maintenance"}, {}),
    )
    monkeypatch.setattr(
        machines,
        "decode_and_inspect_image",
        lambda *_args, **_kw: (b"\x89PNGdata", "image/png", "png", "abcdef123456"),
    )
    uploaded = []
    deleted = []
    monkeypatch.setattr(
        machines,
        "upload_storage_object",
        lambda _u, _s, bucket, path, *_a, **_kw: (uploaded.append((bucket, path)) or f"https://cdn.example/{bucket}/{path}"),
    )
    monkeypatch.setattr(
        machines,
        "delete_storage_object_best_effort",
        lambda _u, _s, bucket, path, **_kw: deleted.append((bucket, path)),
    )

    body = machines.MachineImageUpload(content_type="image/png", data_base64="A" * 32)
    res = machines.upload_machine_image(BRANCH, "washer-sim-01", body, {"id": uuid4()})
    assert res["source_id"] == "washer-sim-01"
    assert res["image_url"].startswith("https://cdn.example/branch-images/")
    assert len(uploaded) == 1
    assert deleted == [("branch-images", "old/path.png")]

    conn2 = MagicMock()
    conn2.execute.return_value.fetchone.return_value = {
        "id": DEVICE,
        "capabilities": {
            "supports_wash": True,
            "image_url": res["image_url"],
            "image_path": uploaded[0][1],
        },
    }
    monkeypatch.setattr(machines, "_database", mock_db(conn2))
    del_res = machines.delete_machine_image(BRANCH, "washer-sim-01", {"id": uuid4()})
    assert del_res == {"source_id": "washer-sim-01", "image_url": None}
    assert deleted[-1] == ("branch-images", uploaded[0][1])


def test_update_machine_label_trims_and_persists(monkeypatch):
    from contextlib import contextmanager
    from unittest.mock import MagicMock
    from uuid import UUID
    from fastapi import HTTPException
    import machine_operations

    branch_id = UUID("11111111-1111-4111-8111-111111111111")
    org_id = UUID("22222222-2222-4222-8222-222222222222")
    user_id = "33333333-3333-4333-8333-333333333333"

    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = {
        "source_id": "washer-sim-01",
        "label": "Front Washer 01",
    }

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(machine_operations, "_database", db)
    monkeypatch.setattr(
        machine_operations,
        "_authorize_branch_access",
        lambda _conn, _uid, _bid, _roles: ({"organization_id": org_id, "role": "machine_maintenance"}, {"id": branch_id}),
    )

    res = machine_operations.update_machine_label(
        branch_id,
        "washer-sim-01",
        machine_operations.MachineLabelUpdate(label="  Front   Washer   01  "),
        user={"id": user_id},
    )
    assert res == {"source_id": "washer-sim-01", "label": "Front Washer 01"}

    # Blank whitespace-only label is rejected with 422
    with pytest.raises(HTTPException) as exc_blank:
        machine_operations.update_machine_label(
            branch_id,
            "washer-sim-01",
            machine_operations.MachineLabelUpdate(label="   "),
            user={"id": user_id},
        )
    assert exc_blank.value.status_code == 422

    # Missing machine returns 404
    conn.execute.return_value.fetchone.return_value = None
    with pytest.raises(HTTPException) as exc_404:
        machine_operations.update_machine_label(
            branch_id,
            "missing-washer",
            machine_operations.MachineLabelUpdate(label="Washer 99"),
            user={"id": user_id},
        )
    assert exc_404.value.status_code == 404
