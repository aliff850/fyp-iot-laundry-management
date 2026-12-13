"""Focused branch authorization and idempotency checks; DB integration remains separate."""

from contextlib import contextmanager
from unittest.mock import MagicMock
from uuid import UUID

import pytest
from fastapi import HTTPException

import branches

USER = "11111111-1111-1111-1111-111111111111"
ORG = UUID("33333333-3333-3333-3333-333333333333")
REQUEST = UUID("44444444-4444-4444-4444-444444444444")


def member(role="owner", state="active"):
    return {"organization_id": ORG, "state": state, "role": role, "active": True, "organization_state": "active"}


def payload():
    return branches.BranchCreate(request_id=REQUEST, name="Campus One", address="Block A", city="Shah Alam",
                                 region="Selangor", postal_code="40100", contact_phone="+60123456789",
                                 opening_hours="Daily 08:00-22:00", primary_manager_user_id=UUID(USER))


def test_stale_owner_role_has_no_database_grant():
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = None
    with pytest.raises(HTTPException) as exc:
        branches._membership(conn, USER)
    assert exc.value.status_code == 403


def test_owner_directory_is_organization_scoped(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [member(), {"personnel_count": 0, "pending_request_count": 0}]
    conn.execute.return_value.fetchall.return_value = []
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)
    result = branches.list_branches({"id": USER})
    assert result["summary"] == {"branch_count": 0, "personnel_count": 0, "pending_request_count": 0}
    directory_call = next(
        c for c in conn.execute.call_args_list
        if "from public.branches b" in c.args[0] and "left join public.profiles p" in c.args[0]
    )
    assert directory_call.args[1] == (ORG,)


def test_approved_unassigned_has_no_branch_access_even_if_assignment_exists(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = member("branch_manager", "approved_unassigned")
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)
    assert branches.list_branches({"id": USER}) == {"branches": [], "summary": None}
    assert not any("public.branch_assignments" in c.args[0] for c in conn.execute.call_args_list)


def test_creation_rejects_ineligible_manager(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [member(), None, None]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)
    with pytest.raises(HTTPException) as exc:
        branches.create_branch(payload(), {"id": USER})
    assert exc.value.status_code == 422
    assert not any("insert into public.branches" in c.args[0] for c in conn.execute.call_args_list)


def test_delete_branch_requires_owner(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = member("branch_manager", "active")
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)
    with pytest.raises(HTTPException) as exc:
        branches.delete_branch(UUID("55555555-5555-5555-5555-555555555555"), {"id": USER})
    assert exc.value.status_code == 403


def test_list_personnel_requires_owner(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = member("branch_manager", "active")
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)
    with pytest.raises(HTTPException) as exc:
        branches.list_personnel({"id": USER})
    assert exc.value.status_code == 403


def test_update_personnel_role_blocks_active_branch_manager_demotion(monkeypatch):
    target_id = UUID("dddddddd-dddd-dddd-dddd-dddddddddddd")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),  # _membership
        {"user_id": target_id, "role": "branch_manager", "state": "active", "active": True},  # target member
        {"?column?": 1},  # assigned branch found
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    with pytest.raises(HTTPException) as exc:
        branches.update_personnel_role(
            target_id, branches.PersonnelRoleUpdate(role="machine_maintenance"), {"id": USER}
        )
    assert exc.value.status_code == 409
    assert "reassign" in exc.value.detail.lower()


def test_update_personnel_role_cannot_change_owner(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),  # _membership
        {"user_id": UUID(USER), "role": "owner", "state": "active", "active": True},  # target member
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    with pytest.raises(HTTPException) as exc:
        branches.update_personnel_role(
            UUID(USER), branches.PersonnelRoleUpdate(role="machine_maintenance"), {"id": USER}
        )
    assert exc.value.status_code == 403


def test_update_personnel_branches_requires_owner(monkeypatch):
    target_id = UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = member("branch_manager", "active")
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    with pytest.raises(HTTPException) as exc:
        branches.update_personnel_branches(
            target_id, branches.PersonnelBranchesUpdate(branch_ids=[]), {"id": USER}
        )
    assert exc.value.status_code == 403


def test_update_personnel_branches_cannot_modify_owner(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"user_id": UUID(USER), "role": "owner", "state": "active", "active": True},
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    with pytest.raises(HTTPException) as exc:
        branches.update_personnel_branches(
            UUID(USER), branches.PersonnelBranchesUpdate(branch_ids=[]), {"id": USER}
        )
    assert exc.value.status_code == 403


def test_update_personnel_branches_blocks_removing_primary_manager(monkeypatch):
    target_id = UUID("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
    branch_id = UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"user_id": target_id, "role": "branch_manager", "state": "active", "active": True},
        {"name": "Subang SS15"},  # primary manager assigned to unassigned branch
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    with pytest.raises(HTTPException) as exc:
        branches.update_personnel_branches(
            target_id, branches.PersonnelBranchesUpdate(branch_ids=[]), {"id": USER}
        )
    assert exc.value.status_code == 409
    assert "primary manager" in exc.value.detail.lower()


def test_get_branch_personnel_unassigned_forbidden(monkeypatch):
    branch_id = UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("machine_maintenance", "active"),
        None,  # not assigned
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    with pytest.raises(HTTPException) as exc:
        branches.get_branch(branch_id, {"id": USER})
    assert exc.value.status_code == 403


def test_get_branch_overview_maintenance_forbidden(monkeypatch):
    branch_id = UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = member("machine_maintenance", "active")
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    with pytest.raises(HTTPException) as exc:
        branches.get_branch_overview(branch_id, {"id": USER})
    assert exc.value.status_code == 403


def test_get_branch_customer_reports_owner_manager_and_maintenance_access(monkeypatch):
    branch_id = UUID("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
    report_id = UUID("12121212-1212-1212-1212-121212121212")
    hist_id = UUID("34343434-3434-3434-3434-343434343434")
    sample_row = {
        "id": report_id,
        "reference_code": "RPT-12121212",
        "branch_id": branch_id,
        "source_id": "washer-sim-01",
        "asset_name": "Washer 01",
        "asset_type": "washer",
        "category": "door_lock",
        "description": "Door latch stuck after cycle completed.",
        "status": "received",
        "source_kind": "customer",
        "reporter_name": "Nurul Aisyah",
        "contact_value": "+60128349102",
        "investigation_notes": None,
        "assigned_specialist_role": None,
        "resolution_reason": None,
        "created_at": "2026-11-18T00:00:00Z",
        "updated_at": "2026-11-18T00:00:00Z",
    }
    sample_hist = {
        "id": hist_id,
        "report_id": report_id,
        "action": "received",
        "actor_role": "customer",
        "note": "Submitted via public customer app",
        "created_at": "2026-11-18T00:00:00Z",
    }
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"id": branch_id, "name": "MSU Shah Alam", "organization_id": ORG},
        member("branch_manager", "active"),
        {"id": branch_id, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        member("machine_maintenance", "active"),
        {"id": branch_id, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        member("lpg_maintenance", "active"),
        member("lpg_maintenance", "active"),
        member("lpg_maintenance", "active"),
    ]
    conn.execute.return_value.fetchall.side_effect = [
        [sample_row], [sample_hist], [],
        [sample_row], [sample_hist], [],
        [sample_row], [sample_hist], [],
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    res_owner = branches.get_branch_customer_reports(branch_id, user={"id": USER})
    assert res_owner["summary"]["total"] == 1
    assert res_owner["summary"]["received"] == 1
    assert res_owner["reports"][0]["reporter_name"] == "Nurul Aisyah"
    assert res_owner["reports"][0]["reporter_contact"] == "+60128349102"

    res_manager = branches.get_branch_customer_reports(branch_id, user={"id": USER})
    assert res_manager["reports"][0]["reporter_contact"] == "+60128349102"

    res_mm = branches.get_branch_customer_reports(branch_id, user={"id": USER})
    assert res_mm["reports"][0]["reporter_name"] == ""
    assert res_mm["reports"][0]["reporter_contact"] == ""

    with pytest.raises(HTTPException) as exc_lpg_get:
        branches.get_branch_customer_reports(branch_id, user={"id": USER})
    assert exc_lpg_get.value.status_code == 403

    with pytest.raises(HTTPException) as exc_lpg_inv:
        branches.investigate_customer_report(
            branch_id,
            str(report_id),
            branches.CustomerReportInvestigateRequest(notes="Check status"),
            user={"id": USER},
        )
    assert exc_lpg_inv.value.status_code == 403

    with pytest.raises(HTTPException) as exc_lpg_res:
        branches.resolve_customer_report(
            branch_id,
            str(report_id),
            branches.CustomerReportResolveRequest(action="dismiss", reason="N/A"),
            user={"id": USER},
        )
    assert exc_lpg_res.value.status_code == 403

    with pytest.raises(ValueError):
        branches.CustomerReportInvestigateRequest(
            notes="Assign to LPG",
            assigned_specialist_role="lpg_maintenance",
        )


def test_get_branch_customer_reports_unassigned_personnel_forbidden(monkeypatch):
    branch_id = UUID("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("machine_maintenance", "active"),
        {"id": branch_id, "name": "MSU Shah Alam", "organization_id": ORG},
        None,
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    with pytest.raises(HTTPException) as exc_mm:
        branches.get_branch_customer_reports(branch_id, user={"id": USER})
    assert exc_mm.value.status_code == 403


def test_customer_report_investigate_and_resolve_lifecycle(monkeypatch):
    branch_id = UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")
    report_id = UUID("12121212-1212-1212-1212-121212121212")
    inv_row = {
        "id": report_id,
        "reference_code": "RPT-12121212",
        "branch_id": branch_id,
        "source_id": "washer-sim-01",
        "asset_name": "Washer 01",
        "asset_type": "washer",
        "category": "door_lock",
        "description": "Door latch stuck after cycle completed.",
        "status": "investigating",
        "source_kind": "customer",
        "reporter_name": "Nurul Aisyah",
        "contact_value": "+60128349102",
        "investigation_notes": "Checked door lock sensor logs; inspecting latch solenoid.",
        "assigned_specialist_role": "machine_maintenance",
        "resolution_reason": None,
        "created_at": "2026-11-18T00:00:00Z",
        "updated_at": "2026-11-18T00:05:00Z",
    }
    res_row = {
        **inv_row,
        "status": "resolved",
        "resolution_reason": "Lubricated door latch mechanism and verified smooth release after spin cycle.",
        "updated_at": "2026-11-18T00:10:00Z",
    }
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("machine_maintenance", "active"),
        {"id": branch_id, "name": "MSU Shah Alam", "organization_id": ORG},
        {"?column?": 1},
        {"id": report_id},
        member("owner", "active"),
        {"id": branch_id, "name": "MSU Shah Alam", "organization_id": ORG},
        {"id": report_id},
    ]
    conn.execute.return_value.fetchall.side_effect = [
        [inv_row],
        [{"id": UUID("44444444-4444-4444-4444-444444444444"), "report_id": report_id, "action": "investigating", "actor_role": "machine_maintenance", "note": "Checked door lock sensor logs.", "created_at": "2026-11-18T00:05:00Z"}],
        [res_row],
        [{"id": UUID("55555555-5555-5555-5555-555555555555"), "report_id": report_id, "action": "resolved", "actor_role": "owner", "note": "Lubricated latch.", "created_at": "2026-11-18T00:10:00Z"}],
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    res_inv = branches.investigate_customer_report(
        branch_id,
        str(report_id),
        branches.CustomerReportInvestigateRequest(
            notes="Checked door lock sensor logs; inspecting latch solenoid.",
            assigned_specialist_role="machine_maintenance",
        ),
        user={"id": USER},
    )
    assert res_inv["success"] is True
    assert res_inv["report"]["status"] == "investigating"
    assert res_inv["report"]["assigned_specialist_role"] == "machine_maintenance"
    assert res_inv["report"]["reporter_contact"] == ""
    assert res_inv["report"]["history"][-1]["action"] == "investigating"
    assert res_inv["report"]["history"][-1]["actor_role"] == "machine_maintenance"

    res_resolve = branches.resolve_customer_report(
        branch_id,
        str(report_id),
        branches.CustomerReportResolveRequest(
            action="resolve",
            reason="Lubricated door latch mechanism and verified smooth release after spin cycle.",
        ),
        user={"id": USER},
    )
    assert res_resolve["success"] is True
    assert res_resolve["report"]["status"] == "resolved"
    assert res_resolve["report"]["resolution_reason"] == "Lubricated door latch mechanism and verified smooth release after spin cycle."
    assert res_resolve["report"]["history"][-1]["action"] == "resolved"
    assert res_resolve["report"]["history"][-1]["actor_role"] == "owner"


def test_remove_primary_manager_from_branch_rejected_409(monkeypatch):
    branch_id = UUID("dddddddd-dddd-dddd-dddd-dddddddddddd")
    mgr_id = UUID("22222222-2222-2222-2222-222222222222")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"id": branch_id, "name": "MSU Shah Alam", "primary_manager_user_id": mgr_id},
        {"user_id": mgr_id, "role": "branch_manager", "state": "active", "active": True},
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    with pytest.raises(HTTPException) as exc:
        branches.remove_personnel_from_branch(branch_id, mgr_id, user={"id": USER})
    assert exc.value.status_code == 409


def test_branch_manager_cannot_change_branch_publication(monkeypatch):
    branch_id = UUID("dddddddd-dddd-dddd-dddd-dddddddddddd")
    existing_row = {
        "id": branch_id,
        "name": "MSU Shah Alam",
        "primary_manager_user_id": UUID(USER),
        "is_published": False,
        "weekly_hours": None,
    }
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("branch_manager", "active"),
        {"?column?": 1},
        existing_row,
        None,
    ]
    @contextmanager
    def db(**_kwargs):
        yield conn
    monkeypatch.setattr(branches, "_database", db)

    payload = branches.BranchUpdate(
        name="MSU Shah Alam",
        address="1 Jalan University",
        city="Shah Alam",
        region="Selangor",
        postal_code="40100",
        contact_phone="+60355216868",
        opening_hours="07:00 - 23:00",
        service_status="open",
        is_published=True,
    )
    with pytest.raises(HTTPException) as exc:
        branches.update_branch(branch_id, payload, user={"id": USER})
    assert exc.value.status_code == 403


def _valid_png_b64() -> str:
    import base64
    import struct
    import zlib

    ihdr = struct.pack(">IIBBBBB", 64, 64, 8, 2, 0, 0, 0)
    ihdr_chunk = struct.pack(">I", len(ihdr)) + b"IHDR" + ihdr + struct.pack(">I", zlib.crc32(b"IHDR" + ihdr) & 0xFFFFFFFF)
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", zlib.crc32(b"IEND") & 0xFFFFFFFF)
    return base64.b64encode(b"\x89PNG\r\n\x1a\n" + ihdr_chunk + iend_chunk).decode("ascii")


def test_branch_images_upload_limit_roles_cover_and_delete(monkeypatch):
    import storage_images

    branch_id = UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")
    img_1 = UUID("dddddddd-dddd-dddd-dddd-dddddddddd01")
    img_2 = UUID("dddddddd-dddd-dddd-dddd-dddddddddd02")
    body = branches.BranchImageUpload(content_type="image/png", data_base64=_valid_png_b64())

    # 1. Specialists cannot upload branch images
    conn_forbidden = MagicMock()
    conn_forbidden.execute.return_value.fetchone.return_value = member("machine_maintenance", "active")

    @contextmanager
    def db_forbidden(**_kwargs):
        yield conn_forbidden

    monkeypatch.setattr(branches, "_database", db_forbidden)
    monkeypatch.setattr(branches, "_configuration", lambda: ("https://proj.supabase.co", "pub", "dsn"))
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "srv-secret")

    with pytest.raises(HTTPException) as exc_role:
        branches.upload_branch_image(branch_id, body, user={"id": USER})
    assert exc_role.value.status_code == 403

    # 2. Enforces 10-image limit
    conn_limit = MagicMock()
    conn_limit.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"id": branch_id, "organization_id": ORG},
    ]
    conn_limit.execute.return_value.fetchall.return_value = [
        {"id": UUID(f"dddddddd-dddd-dddd-dddd-dddddddddd{i:02d}"), "image_url": f"https://img/{i}", "sort_order": i, "created_at": None}
        for i in range(10)
    ]

    @contextmanager
    def db_limit(**_kwargs):
        yield conn_limit

    monkeypatch.setattr(branches, "_database", db_limit)
    with pytest.raises(HTTPException) as exc_cap:
        branches.upload_branch_image(branch_id, body, user={"id": USER})
    assert exc_cap.value.status_code == 422
    assert "at most 10" in str(exc_cap.value.detail)

    # 3. Assigned branch_manager upload succeeds, sets cover, and deletes cleanly
    posted = []
    deleted = []
    monkeypatch.setattr(
        storage_images.httpx,
        "post",
        lambda url, **kw: posted.append((url, kw)) or type("R", (), {"status_code": 200})(),
    )
    monkeypatch.setattr(
        storage_images.httpx,
        "delete",
        lambda url, **kw: deleted.append(url) or type("R", (), {"status_code": 200})(),
    )

    conn_ok = MagicMock()
    conn_ok.execute.return_value.fetchone.side_effect = [
        member("branch_manager", "active"),
        {"?column?": 1},
        {"id": branch_id, "organization_id": ORG},
        member("branch_manager", "active"),
        {"?column?": 1},
        {"id": branch_id, "organization_id": ORG},
        {"id": img_2, "image_url": "https://proj.supabase.co/storage/v1/object/public/branch-images/x.png", "sort_order": 1, "created_at": None},
    ]
    conn_ok.execute.return_value.fetchall.side_effect = [
        [{"id": img_1, "image_url": "https://proj.supabase.co/storage/v1/object/public/branch-images/a.png", "sort_order": 0, "created_at": None}],
        [{"sort_order": 0}],
        [
            {"id": img_1, "image_url": "https://proj.supabase.co/storage/v1/object/public/branch-images/a.png", "sort_order": 0, "created_at": None},
            {"id": img_2, "image_url": "https://proj.supabase.co/storage/v1/object/public/branch-images/x.png", "sort_order": 1, "created_at": None},
        ],
    ]

    @contextmanager
    def db_ok(**_kwargs):
        yield conn_ok

    monkeypatch.setattr(branches, "_database", db_ok)
    uploaded = branches.upload_branch_image(branch_id, body, user={"id": USER})
    assert len(posted) == 1
    assert f"branch-images/{ORG}/{branch_id}/img-" in posted[0][0]
    assert len(uploaded["images"]) == 2

    # Set cover reorders target to index 0
    conn_cover = MagicMock()
    conn_cover.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"id": branch_id, "organization_id": ORG},
    ]
    conn_cover.execute.return_value.fetchall.side_effect = [
        [{"id": img_1}, {"id": img_2}],
        [
            {"id": img_2, "image_url": "https://img/2", "sort_order": 0, "created_at": None},
            {"id": img_1, "image_url": "https://img/1", "sort_order": 1, "created_at": None},
        ],
    ]

    @contextmanager
    def db_cover(**_kwargs):
        yield conn_cover

    monkeypatch.setattr(branches, "_database", db_cover)
    reordered = branches.set_branch_cover_image(branch_id, img_2, user={"id": USER})
    assert reordered["images"][0]["id"] == str(img_2)

    # Delete removes row and invokes storage cleanup
    conn_del = MagicMock()
    conn_del.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"id": branch_id, "organization_id": ORG},
        {"storage_path": f"{ORG}/{branch_id}/img-2.png"},
    ]
    conn_del.execute.return_value.fetchall.side_effect = [
        [{"id": img_1}],
        [{"id": img_1, "image_url": "https://img/1", "sort_order": 0, "created_at": None}],
    ]

    @contextmanager
    def db_del(**_kwargs):
        yield conn_del

    monkeypatch.setattr(branches, "_database", db_del)
    after_del = branches.delete_branch_image(branch_id, img_2, user={"id": USER})
    assert len(after_del["images"]) == 1
    assert len(deleted) == 1
    assert deleted[0].endswith(f"{ORG}/{branch_id}/img-2.png")


def test_manager_options_excludes_unassigned_role(monkeypatch):
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = [
        {"user_id": UUID(USER), "full_name": "Owner One", "role": "owner"},
        {"user_id": UUID("22222222-2222-2222-2222-222222222222"), "full_name": "Mgr One", "role": "branch_manager"},
    ]

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branches, "_database", db)
    conn.execute.return_value.fetchone.return_value = member("owner", "active")

    res = branches.manager_options(user={"id": USER})
    assert len(res["managers"]) == 2
    assert {m["role"] for m in res["managers"]} == {"owner", "branch_manager"}
    sql_calls = [c.args[0] for c in conn.execute.call_args_list]
    assert any("role='branch_manager'" in sql and "role is null" not in sql for sql in sql_calls)


def test_update_branch_rejects_unassigned_manager_without_promotion(monkeypatch):
    branch_id = UUID("dddddddd-dddd-dddd-dddd-dddddddddddd")
    new_mgr_id = UUID("33333333-3333-3333-3333-333333333333")
    existing_row = {
        "id": branch_id,
        "name": "MSU Shah Alam",
        "primary_manager_user_id": UUID(USER),
        "is_published": False,
        "weekly_hours": None,
    }
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        existing_row,
        None,  # duplicate check
        None,  # manager eligibility check excludes role is null
    ]

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branches, "_database", db)
    payload = branches.BranchUpdate(
        name="MSU Shah Alam",
        address="1 Jalan University",
        city="Shah Alam",
        region="Selangor",
        postal_code="40100",
        contact_phone="+60355216868",
        opening_hours="07:00 - 23:00",
        service_status="open",
        primary_manager_user_id=new_mgr_id,
    )

    with pytest.raises(HTTPException) as exc:
        branches.update_branch(branch_id, payload, user={"id": USER})
    assert exc.value.status_code == 422
    assert not any("set state='active', role='branch_manager'" in c.args[0] for c in conn.execute.call_args_list)


def test_update_personnel_branches_rejects_null_role_422(monkeypatch):
    target_id = UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    branch_id = UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"user_id": target_id, "role": None, "state": "approved_unassigned", "active": True},
    ]

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branches, "_database", db)
    with pytest.raises(HTTPException) as exc:
        branches.update_personnel_branches(
            target_id,
            branches.PersonnelBranchesUpdate(branch_ids=[branch_id]),
            user={"id": USER},
        )
    assert exc.value.status_code == 422
    assert "approved personnel directory" in exc.value.detail.lower()


def test_update_personnel_branches_rejects_second_branch_manager_409(monkeypatch):
    target_id = UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    branch_id = UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"user_id": target_id, "role": "branch_manager", "state": "approved_unassigned", "active": True},
        {"count": 1},
        None,  # primary manager removal guard
        {"name": "MSU Shah Alam"},  # another branch_manager already assigned
    ]

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branches, "_database", db)
    with pytest.raises(HTTPException) as exc:
        branches.update_personnel_branches(
            target_id,
            branches.PersonnelBranchesUpdate(branch_ids=[branch_id]),
            user={"id": USER},
        )
    assert exc.value.status_code == 409
    assert "already has an assigned branch manager" in exc.value.detail.lower()


def test_remove_personnel_from_branch_preserves_role_across_remaining_branches(monkeypatch):
    branch_id = UUID("dddddddd-dddd-dddd-dddd-dddddddddddd")
    staff_id = UUID("44444444-4444-4444-4444-444444444444")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"id": branch_id, "name": "MSU Shah Alam", "primary_manager_user_id": UUID(USER)},
        {"user_id": staff_id, "role": "machine_maintenance", "state": "active", "active": True},
        {"cnt": 1},
    ]

    @contextmanager
    def db(**_kwargs):
        yield conn

    role_meta_calls = []
    monkeypatch.setattr(branches, "_database", db)
    monkeypatch.setattr(branches, "_role_metadata", lambda *args: role_meta_calls.append(args))

    res = branches.remove_personnel_from_branch(branch_id, staff_id, user={"id": USER})
    assert res["success"] is True
    assert res["role"] == "machine_maintenance"
    assert res["state"] == "active"
    assert res["remaining_branch_count"] == 1
    assert role_meta_calls == []
    assert not any("role=null" in c.args[0] for c in conn.execute.call_args_list)


def test_remove_personnel_from_branch_last_branch_sets_unassigned_state_preserving_role(monkeypatch):
    branch_id = UUID("dddddddd-dddd-dddd-dddd-dddddddddddd")
    staff_id = UUID("55555555-5555-5555-5555-555555555555")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"id": branch_id, "name": "Subang SS15", "primary_manager_user_id": UUID(USER)},
        {"user_id": staff_id, "role": "lpg_maintenance", "state": "active", "active": True},
        {"cnt": 0},
    ]

    @contextmanager
    def db(**_kwargs):
        yield conn

    role_meta_calls = []
    monkeypatch.setattr(branches, "_database", db)
    monkeypatch.setattr(branches, "_role_metadata", lambda *args: role_meta_calls.append(args))
    monkeypatch.setattr("push_notifications.revoke_user_push_subscriptions", lambda *args: None)

    res = branches.remove_personnel_from_branch(branch_id, staff_id, user={"id": USER})
    assert res["success"] is True
    assert res["role"] == "lpg_maintenance"
    assert res["state"] == "approved_unassigned"
    assert res["remaining_branch_count"] == 0
    assert role_meta_calls == []
    assert not any("role=null" in c.args[0] for c in conn.execute.call_args_list)


def test_update_personnel_role_to_none_clears_branch_assignments(monkeypatch):
    target_id = UUID("66666666-6666-6666-6666-666666666666")
    conn = MagicMock()
    conn.execute.return_value.fetchone.side_effect = [
        member("owner", "active"),
        {"user_id": target_id, "role": "machine_maintenance", "state": "active", "active": True},
    ]

    @contextmanager
    def db(**_kwargs):
        yield conn

    role_meta_calls = []
    monkeypatch.setattr(branches, "_database", db)
    monkeypatch.setattr(branches, "_admin_user", lambda uid: {"id": uid, "email_confirmed_at": "2026-01-01T00:00:00Z"})
    monkeypatch.setattr(branches, "_assert_confirmed_active", lambda target: None)
    monkeypatch.setattr(branches, "_role_metadata", lambda uid, role, admin: role_meta_calls.append((uid, role)))
    monkeypatch.setattr("push_notifications.revoke_user_push_subscriptions", lambda *args: None)

    res = branches.update_personnel_role(
        target_id, branches.PersonnelRoleUpdate(role=None), user={"id": USER}
    )
    assert res["success"] is True
    assert res["role"] is None
    assert res["state"] == "approved_unassigned"
    assert role_meta_calls == [(str(target_id), None)]
    assert any("delete from public.branch_assignments" in c.args[0] for c in conn.execute.call_args_list)
