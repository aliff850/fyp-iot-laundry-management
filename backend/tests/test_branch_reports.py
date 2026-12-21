"""Focused unit tests for protected branch executive report generation, scoring, and LLM fallback."""

from contextlib import contextmanager
import json
from unittest.mock import MagicMock
from uuid import UUID

from fastapi.testclient import TestClient
import httpx
import pytest

import branch_reports
import main
from onboarding import _user

USER_ID = "11111111-1111-1111-1111-111111111111"
ORG_ID = UUID("33333333-3333-3333-3333-333333333333")
BRANCH_A = UUID("44444444-4444-4444-4444-444444444444")
FOREIGN_BRANCH = UUID("99999999-9999-9999-9999-999999999999")


def _sample_analytics(
    *,
    scope: str = "all",
    completed_cycles: int = 50,
    completion_rate_pct: float | None = 98.0,
    faulted: int = 0,
    total_incidents: int = 0,
    critical_incidents: int = 0,
    unresolved_incidents: int = 0,
    unresolved_critical_incidents: int | None = None,
    total_complaints: int = 0,
    active_complaints: int = 0,
    active_days: int = 6,
    total_days: int = 7,
) -> dict:
    revenue_series = [
        {
            "bucket": f"2026-11-{10 + idx:02d}",
            "label": f"{10 + idx} Nov",
            "period_revenue_myr": "25.00" if idx < active_days else "0.00",
            "cumulative_revenue_myr": "25.00",
        }
        for idx in range(total_days)
    ]
    return {
        "branch_id": scope,
        "period": "week",
        "granularity": "day",
        "timezone": "Asia/Kuala_Lumpur",
        "coverage": "recorded_cloud_telemetry",
        "summary": {
            "completed_cycles": completed_cycles,
            "running_seconds": completed_cycles * 1800,
            "running_minutes": float(completed_cycles * 30),
            "estimated_revenue_myr": f"{completed_cycles * 5:.2f}",
            "avg_gas_ppm": 12.5,
            "gas_node_count": 1,
            "total_lpg_nodes": 1,
            "gas_aggregation_mode": "single_node",
            "complaints_total": total_complaints,
            "incidents_total": total_incidents,
        },
        "programs": [{"program_id": "quick", "label": "Quick"}],
        "machines": [
            {
                "source_id": "sim-washer-01",
                "label": "Washer 01",
                "device_type": "washer",
                "completed_cycles": completed_cycles,
                "running_seconds": completed_cycles * 1800,
                "running_minutes": float(completed_cycles * 30),
                "estimated_revenue_myr": f"{completed_cycles * 5:.2f}",
                "breakdown_count": total_incidents,
                "cycles_by_program": {"quick": completed_cycles},
            }
        ],
        "branch_breakdown": [
            {
                "branch_id": str(BRANCH_A),
                "branch_name": "MSU Shah Alam",
                "completed_cycles": completed_cycles,
                "running_seconds": completed_cycles * 1800,
                "running_minutes": float(completed_cycles * 30),
                "estimated_revenue_myr": f"{completed_cycles * 5:.2f}",
                "revenue_share_pct": 100.0 if completed_cycles else None,
            }
        ],
        "branch_reliability": [
            {
                "branch_id": str(BRANCH_A),
                "branch_name": "MSU Shah Alam",
                "machine_incidents": total_incidents,
                "lpg_incidents": 0,
                "total_incidents": total_incidents,
                "unresolved_incidents": unresolved_incidents,
            }
        ],
        "program_breakdown": [
            {
                "program_id": "quick",
                "label": "Quick",
                "completed_cycles": completed_cycles,
                "estimated_revenue_myr": f"{completed_cycles * 5:.2f}",
                "avg_revenue_myr": "5.00" if completed_cycles else None,
                "share_pct": 100.0 if completed_cycles else None,
            }
        ],
        "cycle_outcomes": {
            "completed": completed_cycles,
            "stopped": 0,
            "faulted": faulted,
            "interrupted": 0,
            "total": completed_cycles + faulted,
            "completion_rate_pct": completion_rate_pct,
        },
        "hourly_demand": [
            {
                "hour": 10,
                "hour_label": "10:00",
                "completed_cycles": completed_cycles,
                "estimated_revenue_myr": f"{completed_cycles * 5:.2f}",
            }
        ],
        "revenue_series": revenue_series,
        "gas_series": {
            "aggregation_mode": "single_node",
            "node_count": 1,
            "nodes": [],
            "series": [],
            "node_series": [],
        },
        "incident_metrics": {
            "total_incidents": total_incidents,
            "open_count": unresolved_incidents,
            "acknowledged_count": 0,
            "resolved_count": max(0, total_incidents - unresolved_incidents),
            "warning_count": max(0, total_incidents - critical_incidents),
            "critical_count": critical_incidents,
            "unresolved_critical_count": (
                unresolved_critical_incidents
                if unresolved_critical_incidents is not None
                else min(critical_incidents, unresolved_incidents)
            ),
            "machine_count": total_incidents,
            "lpg_count": 0,
            "avg_acknowledge_minutes": 4.0 if total_incidents else None,
            "avg_resolve_minutes": 20.0 if total_incidents else None,
            "ack_sample_count": total_incidents,
            "resolve_sample_count": max(0, total_incidents - unresolved_incidents),
            "series": [],
        },
        "complaints": {
            "implemented": True,
            "source": "customer_reports",
            "total": total_complaints,
            "active_count": active_complaints,
            "resolved_count": max(0, total_complaints - active_complaints),
            "dismissed_count": 0,
            "categories": (
                [{"category": "wont_start", "label": "Won't Start", "count": total_complaints}]
                if total_complaints
                else []
            ),
            "series": [],
        },
    }


def test_health_score_tiers_and_insufficient_data_guard():
    empty = _sample_analytics(
        completed_cycles=0,
        completion_rate_pct=None,
        faulted=0,
        total_incidents=0,
        total_complaints=0,
        active_days=0,
    )
    empty_health = branch_reports.compute_health_score(empty)
    assert empty_health["score"] is None
    assert empty_health["tier"] == "insufficient_data"
    assert empty_health["data_sufficiency"] == "insufficient_data"

    healthy = branch_reports.compute_health_score(
        _sample_analytics(
            completed_cycles=60,
            completion_rate_pct=100.0,
            total_incidents=0,
            total_complaints=0,
            active_days=6,
        )
    )
    assert healthy["score"] == 100
    assert healthy["tier"] == "healthy"
    assert healthy["label"] == "Healthy"

    degraded = branch_reports.compute_health_score(
        _sample_analytics(
            completed_cycles=20,
            completion_rate_pct=85.0,
            faulted=2,
            total_incidents=6,
            critical_incidents=4,
            unresolved_incidents=4,
            unresolved_critical_incidents=4,
            total_complaints=6,
            active_complaints=5,
            active_days=5,
        )
    )
    assert degraded["score"] is not None
    assert degraded["score"] < 40
    assert degraded["tier"] == "critical"

    # Realistic branch with mostly-resolved historical incidents stays measurable (> 0/40)
    with_open_critical = branch_reports.compute_health_score(
        _sample_analytics(
            scope=str(BRANCH_A),
            completed_cycles=52,
            completion_rate_pct=96.3,
            faulted=1,
            total_incidents=15,
            critical_incidents=12,
            unresolved_incidents=1,
            unresolved_critical_incidents=1,
            total_complaints=3,
            active_complaints=0,
            active_days=10,
            total_days=30,
        )
    )
    by_key = {f["key"]: f["score"] for f in with_open_critical["factors"]}
    assert by_key["incident_reliability"] == 16.7
    assert by_key["customer_experience"] == 28.0

    all_resolved = branch_reports.compute_health_score(
        _sample_analytics(
            scope=str(BRANCH_A),
            completed_cycles=52,
            completion_rate_pct=96.3,
            faulted=1,
            total_incidents=15,
            critical_incidents=12,
            unresolved_incidents=0,
            unresolved_critical_incidents=0,
            total_complaints=3,
            active_complaints=0,
            active_days=10,
            total_days=30,
        )
    )
    resolved_by_key = {f["key"]: f["score"] for f in all_resolved["factors"]}
    assert resolved_by_key["incident_reliability"] == 25.3


def test_synthesize_report_narrative_falls_back_cleanly_when_unconfigured(monkeypatch):
    monkeypatch.delenv("REPORT_LLM_API_BASE_URL", raising=False)
    monkeypatch.delenv("REPORT_LLM_API_KEY", raising=False)
    analytics = _sample_analytics()
    health = branch_reports.compute_health_score(analytics)
    facts = branch_reports._extract_llm_facts(
        organization_name="SpinSense Laundry",
        scope="all",
        scope_label="All Branches",
        period="week",
        analytics=analytics,
        health=health,
    )
    narrative = branch_reports.synthesize_report_narrative(facts)
    assert narrative["source"] == "rule_based_fallback"
    assert narrative["fallback_reason"] == "not_configured"
    assert "99%" in narrative["summary"] or "100%" in narrative["summary"]
    assert "estimated revenue" in narrative["summary"].lower()


def test_narrative_returns_no_data_available_without_calling_llm_when_empty(monkeypatch):
    monkeypatch.setenv("REPORT_LLM_API_BASE_URL", "https://api.groq.com/openai/v1")
    monkeypatch.setenv("REPORT_LLM_API_KEY", "test-groq-key")

    def fail_if_called(*args, **kwargs):
        raise AssertionError("httpx.Client should not be called when health score is None")

    monkeypatch.setattr(branch_reports.httpx, "Client", fail_if_called)

    empty = _sample_analytics(
        completed_cycles=0,
        completion_rate_pct=None,
        faulted=0,
        total_incidents=0,
        total_complaints=0,
        active_days=0,
    )
    empty_health = branch_reports.compute_health_score(empty)
    facts = branch_reports._extract_llm_facts(
        organization_name="SpinSense Laundry",
        scope="all",
        scope_label="All Branches",
        period="week",
        analytics=empty,
        health=empty_health,
    )
    assert branch_reports.build_fallback_narrative(facts) == "No data available."
    narrative = branch_reports.synthesize_report_narrative(facts)
    assert narrative == {
        "summary": "No data available.",
        "source": "rule_based",
        "model": None,
        "fallback_reason": None,
    }


def test_synthesize_report_narrative_calls_openai_compatible_endpoint_without_pii(monkeypatch):
    monkeypatch.setenv("REPORT_LLM_API_BASE_URL", "https://api.groq.com/openai/v1")
    monkeypatch.setenv("REPORT_LLM_API_KEY", "test-groq-key")
    monkeypatch.delenv("REPORT_LLM_MODEL", raising=False)

    captured: dict = {}

    class FakeResponse:
        status_code = 200

        def json(self):
            return {
                "model": "openai/gpt-oss-20b",
                "choices": [
                    {
                        "message": {
                            "content": (
                                "  SpinSense Laundry achieved a 100% Healthy score over the last 7 days, "
                                "producing RM 250.00 in estimated revenue across 50 completed cycles with zero incidents.  "
                            )
                        }
                    }
                ],
            }

    class FakeClient:
        def __init__(self, timeout):
            captured["timeout"] = timeout

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def post(self, url, headers=None, json=None):
            captured["url"] = url
            captured["headers"] = headers
            captured["json"] = json
            return FakeResponse()

    monkeypatch.setattr(branch_reports.httpx, "Client", FakeClient)

    analytics = _sample_analytics()
    health = branch_reports.compute_health_score(analytics)
    facts = branch_reports._extract_llm_facts(
        organization_name="SpinSense Laundry",
        scope="all",
        scope_label="All Branches",
        period="week",
        analytics=analytics,
        health=health,
    )
    narrative = branch_reports.synthesize_report_narrative(facts)

    assert narrative["source"] == "llm"
    assert narrative["model"] == "openai/gpt-oss-20b"
    assert captured["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert captured["headers"]["Authorization"] == "Bearer test-groq-key"
    assert captured["json"]["model"] == "openai/gpt-oss-20b"
    assert captured["json"]["max_completion_tokens"] == 1024
    assert captured["json"]["reasoning_effort"] == "low"
    assert "max_tokens" not in captured["json"]
    sent_payload = json.loads(captured["json"]["messages"][1]["content"])
    assert "email" not in sent_payload
    assert "phone" not in sent_payload
    assert sent_payload["health_score_pct"] == health["score"]


def test_synthesize_report_narrative_maps_model_not_found(monkeypatch):
    monkeypatch.setenv("REPORT_LLM_API_BASE_URL", "https://api.groq.com/openai/v1")
    monkeypatch.setenv("REPORT_LLM_API_KEY", "test-groq-key")

    class NotFoundResponse:
        status_code = 404

        def json(self):
            return {
                "error": {
                    "message": "The model does not exist",
                    "type": "invalid_request_error",
                    "code": "model_not_found",
                }
            }

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def post(self, *_args, **_kwargs):
            return NotFoundResponse()

    monkeypatch.setattr(branch_reports.httpx, "Client", FakeClient)
    analytics = _sample_analytics()
    health = branch_reports.compute_health_score(analytics)
    facts = branch_reports._extract_llm_facts(
        organization_name="SpinSense Laundry",
        scope="all",
        scope_label="All Branches",
        period="week",
        analytics=analytics,
        health=health,
    )
    narrative = branch_reports.synthesize_report_narrative(facts)
    assert narrative["source"] == "rule_based_fallback"
    assert narrative["fallback_reason"] == "model_not_found"


def test_synthesize_report_narrative_handles_upstream_timeout(monkeypatch):
    monkeypatch.setenv("REPORT_LLM_API_BASE_URL", "https://api.groq.com/openai/v1")
    monkeypatch.setenv("REPORT_LLM_API_KEY", "test-groq-key")

    class TimeoutClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def post(self, *_args, **_kwargs):
            raise httpx.ReadTimeout("timed out")

    monkeypatch.setattr(branch_reports.httpx, "Client", TimeoutClient)
    analytics = _sample_analytics()
    health = branch_reports.compute_health_score(analytics)
    facts = branch_reports._extract_llm_facts(
        organization_name="SpinSense Laundry",
        scope="all",
        scope_label="All Branches",
        period="month",
        analytics=analytics,
        health=health,
    )
    narrative = branch_reports.synthesize_report_narrative(facts)
    assert narrative["source"] == "rule_based_fallback"
    assert narrative["fallback_reason"] == "timeout"
    assert len(narrative["summary"]) > 20


@pytest.mark.parametrize("role", ["branch_manager", "machine_maintenance", "lpg_maintenance"])
def test_report_endpoint_rejects_non_owner_roles(monkeypatch, role):
    conn = MagicMock()
    monkeypatch.setattr(
        branch_reports,
        "_membership",
        lambda _c, _u: {
            "organization_id": ORG_ID,
            "state": "active",
            "role": role,
            "active": True,
            "organization_state": "active",
        },
    )

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_reports, "_database", db)
    main.app.dependency_overrides[_user] = lambda: {"id": USER_ID}
    try:
        client = TestClient(main.app)
        resp = client.post(
            "/organization/reports/generate",
            json={"branch_id": "all", "period": "week"},
        )
        assert resp.status_code == 403
    finally:
        main.app.dependency_overrides.pop(_user, None)


def test_report_endpoint_rejects_day_period_and_foreign_branch(monkeypatch):
    conn = MagicMock()

    def execute(sql, _params=()):
        result = MagicMock()
        if "from public.organizations" in sql:
            result.fetchone.return_value = {"name": "SpinSense Laundry"}
        elif "from public.branches where id =" in sql:
            result.fetchone.return_value = None
        else:
            result.fetchall.return_value = []
        return result

    conn.execute.side_effect = execute
    monkeypatch.setattr(
        branch_reports,
        "_membership",
        lambda _c, _u: {
            "organization_id": ORG_ID,
            "state": "active",
            "role": "owner",
            "active": True,
            "organization_state": "active",
        },
    )

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_reports, "_database", db)
    main.app.dependency_overrides[_user] = lambda: {"id": USER_ID}
    try:
        client = TestClient(main.app)
        bad_period = client.post(
            "/organization/reports/generate",
            json={"branch_id": "all", "period": "day"},
        )
        assert bad_period.status_code == 422

        foreign_branch = client.post(
            "/organization/reports/generate",
            json={"branch_id": str(FOREIGN_BRANCH), "period": "month"},
        )
        assert foreign_branch.status_code == 404
    finally:
        main.app.dependency_overrides.pop(_user, None)


def test_report_endpoint_defaults_to_standard_summary_and_supports_opt_in_llm(monkeypatch):
    monkeypatch.setenv("REPORT_LLM_API_BASE_URL", "https://api.groq.com/openai/v1")
    monkeypatch.setenv("REPORT_LLM_API_KEY", "test-groq-key")
    conn = MagicMock()

    def execute(sql, _params=()):
        result = MagicMock()
        if "from public.organizations" in sql:
            result.fetchone.return_value = {"name": "SpinSense Laundry"}
        elif "from public.branches where id =" in sql:
            result.fetchone.return_value = {"id": BRANCH_A, "name": "MSU Shah Alam"}
        else:
            result.fetchall.return_value = []
        return result

    conn.execute.side_effect = execute
    monkeypatch.setattr(
        branch_reports,
        "_membership",
        lambda _c, _u: {
            "organization_id": ORG_ID,
            "state": "active",
            "role": "owner",
            "active": True,
            "organization_state": "active",
        },
    )
    monkeypatch.setattr(
        branch_reports,
        "_fetch_analytics_for_branches",
        lambda **_kwargs: _sample_analytics(scope=str(BRANCH_A)),
    )

    llm_calls = 0

    def fake_synthesize(_facts):
        nonlocal llm_calls
        llm_calls += 1
        return {
            "summary": "AI synthesized report overview across 50 completed cycles.",
            "source": "llm",
            "model": "openai/gpt-oss-20b",
            "fallback_reason": None,
        }

    monkeypatch.setattr(branch_reports, "synthesize_report_narrative", fake_synthesize)

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_reports, "_database", db)
    main.app.dependency_overrides[_user] = lambda: {"id": USER_ID}
    try:
        client = TestClient(main.app)
        resp = client.post(
            "/organization/reports/generate",
            json={"branch_id": str(BRANCH_A), "period": "month"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["organization_name"] == "SpinSense Laundry"
        assert body["scope"] == str(BRANCH_A)
        assert body["scope_label"] == "MSU Shah Alam"
        assert body["period"] == "month"
        assert body["period_label"] == "Last 30 Days"
        assert body["health"]["score"] == 100
        assert body["narrative"]["source"] == "rule_based"
        assert body["narrative"]["fallback_reason"] is None
        assert llm_calls == 0

        resp_ai = client.post(
            "/organization/reports/generate",
            json={"branch_id": str(BRANCH_A), "period": "month", "use_llm": True},
        )
        assert resp_ai.status_code == 200
        assert resp_ai.json()["narrative"]["source"] == "llm"
        assert resp_ai.json()["narrative"]["model"] == "openai/gpt-oss-20b"
        assert llm_calls == 1
    finally:
        main.app.dependency_overrides.pop(_user, None)


def test_biweek_period_report_and_owner_schedule_endpoints(monkeypatch):
    from datetime import datetime, timezone

    conn = MagicMock()
    captured_sql: list[tuple[str, tuple]] = []

    def execute(sql, params=()):
        captured_sql.append((sql, params))
        result = MagicMock()
        if "from public.organizations" in sql:
            result.fetchone.return_value = {"name": "SpinSense Laundry"}
        elif "from public.branches where id =" in sql:
            result.fetchone.return_value = {"id": BRANCH_A, "name": "MSU Shah Alam"}
        elif "from public.profiles p" in sql:
            result.fetchone.return_value = {"email": "owner@spinsense.app", "full_name": "Aliff"}
        elif "insert into public.report_email_schedules" in sql:
            result.fetchone.return_value = {
                "enabled": params[2],
                "interval_days": params[3],
                "report_theme": params[4],
                "next_due_at": params[5],
                "last_sent_at": None,
                "last_status": None,
                "last_error": None,
            }
        elif "from public.report_email_schedules" in sql:
            result.fetchone.return_value = None
        else:
            result.fetchall.return_value = []
        return result

    conn.execute.side_effect = execute
    monkeypatch.setattr(
        branch_reports,
        "_membership",
        lambda _c, _u: {
            "organization_id": ORG_ID,
            "organization_name": "SpinSense Laundry",
            "state": "active",
            "role": "owner",
            "active": True,
            "organization_state": "active",
        },
    )
    monkeypatch.setattr(
        branch_reports,
        "_fetch_analytics_for_branches",
        lambda **_kwargs: _sample_analytics(scope="all"),
    )

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_reports, "_database", db)
    main.app.dependency_overrides[_user] = lambda: {"id": USER_ID}
    try:
        client = TestClient(main.app)

        biweek_res = client.post(
            "/organization/reports/generate",
            json={"branch_id": "all", "period": "biweek"},
        )
        assert biweek_res.status_code == 200
        assert biweek_res.json()["period"] == "biweek"
        assert biweek_res.json()["period_label"] == "Last 14 Days"

        default_sched = client.get("/organization/reports/email-schedule")
        assert default_sched.status_code == 200
        assert default_sched.json()["enabled"] is False
        assert default_sched.json()["interval_days"] == 7
        assert default_sched.json()["report_theme"] == "dark"
        assert default_sched.json()["recipient_email"] == "owner@spinsense.app"

        saved_sched = client.put(
            "/organization/reports/email-schedule",
            json={"enabled": True, "interval_days": 14, "report_theme": "light"},
        )
        assert saved_sched.status_code == 200
        saved_body = saved_sched.json()
        assert saved_body["enabled"] is True
        assert saved_body["interval_days"] == 14
        assert saved_body["report_theme"] == "light"
        assert saved_body["next_due_at"] is not None

        insert_calls = [p for sql, p in captured_sql if "insert into public.report_email_schedules" in sql]
        assert len(insert_calls) == 1
        scheduled_due = insert_calls[0][5]
        days_ahead = (scheduled_due - datetime.now(timezone.utc)).total_seconds() / 86400.0
        assert 13.9 <= days_ahead <= 14.1

        monkeypatch.delenv("GITHUB_DISPATCH_TOKEN", raising=False)
        unconfigured_send = client.post(
            "/organization/reports/email-schedule/send-now",
            json={"interval_days": 14, "report_theme": "dark"},
        )
        assert unconfigured_send.status_code == 503

        monkeypatch.setenv("GITHUB_DISPATCH_TOKEN", "ghp-test-token")
        dispatched = {}

        def fake_post(url, headers=None, json=None, timeout=None):
            dispatched["url"] = url
            dispatched["headers"] = headers
            dispatched["json"] = json
            resp = MagicMock()
            resp.status_code = 204
            return resp

        monkeypatch.setattr(branch_reports.httpx, "post", fake_post)
        send_now = client.post(
            "/organization/reports/email-schedule/send-now",
            json={"interval_days": 14, "report_theme": "light"},
        )
        assert send_now.status_code == 200
        assert send_now.json()["queued"] is True
        assert send_now.json()["recipient_email"] == "owner@spinsense.app"
        assert "scheduled-reports.yml/dispatches" in dispatched["url"]
        assert dispatched["json"]["inputs"] == {
            "organization_id": str(ORG_ID),
            "interval_days": "14",
            "report_theme": "light",
            "send_mode": "manual",
        }
    finally:
        main.app.dependency_overrides.pop(_user, None)


def test_internal_scheduled_report_routes_enforce_secret_and_deliver_pdf(monkeypatch):
    import base64

    monkeypatch.setenv("SCHEDULED_REPORTS_CRON_SECRET", "super-cron-secret")
    conn = MagicMock()
    executed_updates: list[tuple[str, tuple]] = []

    def execute(sql, params=()):
        result = MagicMock()
        if "from public.report_email_schedules s" in sql:
            result.fetchall.return_value = [
                {"organization_id": ORG_ID, "interval_days": 7, "report_theme": "dark"}
            ]
        elif "owner_email" in sql:
            result.fetchone.return_value = {
                "organization_name": "SpinSense Laundry",
                "owner_name": "Aliff",
                "owner_email": "owner@spinsense.app",
            }
        elif "from public.organizations where id = %s" in sql and "state" in sql:
            result.fetchone.return_value = {
                "id": ORG_ID,
                "name": "SpinSense Laundry",
                "state": "active",
            }
        elif "from public.organizations" in sql:
            result.fetchone.return_value = {"name": "SpinSense Laundry"}
        elif "update public.report_email_schedules" in sql:
            executed_updates.append((sql, params))
            result.fetchone.return_value = None
        else:
            result.fetchall.return_value = []
        return result

    conn.execute.side_effect = execute
    monkeypatch.setattr(
        branch_reports,
        "_fetch_analytics_for_branches",
        lambda **_kwargs: _sample_analytics(scope="all"),
    )

    llm_calls = 0

    def fail_if_llm_called(_facts):
        nonlocal llm_calls
        llm_calls += 1
        return {"summary": "unused", "source": "llm", "model": "unused", "fallback_reason": None}

    monkeypatch.setattr(branch_reports, "synthesize_report_narrative", fail_if_llm_called)

    captured_emails: list[dict] = []

    def fake_send_email(**kwargs):
        captured_emails.append(kwargs)
        return {"status": "sent", "detail": "Scheduled PDF report sent via Brevo."}

    monkeypatch.setattr(branch_reports, "send_transactional_email", fake_send_email)

    @contextmanager
    def db(**_kwargs):
        yield conn

    monkeypatch.setattr(branch_reports, "_database", db)
    client = TestClient(main.app)

    unauthorized = client.get("/internal/scheduled-reports/due")
    assert unauthorized.status_code == 403

    wrong_secret = client.get(
        "/internal/scheduled-reports/due",
        headers={"X-Cron-Secret": "wrong-secret"},
    )
    assert wrong_secret.status_code == 403

    due_res = client.get(
        "/internal/scheduled-reports/due",
        headers={"X-Cron-Secret": "super-cron-secret"},
    )
    assert due_res.status_code == 200
    assert due_res.json() == {
        "due": [
            {"organization_id": str(ORG_ID), "interval_days": 7, "report_theme": "dark"}
        ]
    }

    render_res = client.post(
        "/internal/scheduled-reports/render-payload",
        headers={"X-Cron-Secret": "super-cron-secret"},
        json={"organization_id": str(ORG_ID), "interval_days": 14},
    )
    assert render_res.status_code == 200
    assert render_res.json()["scope"] == "all"
    assert render_res.json()["period"] == "biweek"
    assert render_res.json()["narrative"]["source"] == "rule_based"
    assert llm_calls == 0

    bad_pdf = client.post(
        "/internal/scheduled-reports/deliver",
        headers={"X-Cron-Secret": "super-cron-secret"},
        json={
            "organization_id": str(ORG_ID),
            "interval_days": 7,
            "send_mode": "scheduled",
            "pdf_base64": base64.b64encode(b"not-a-pdf").decode("ascii"),
            "filename": "bad.pdf",
        },
    )
    assert bad_pdf.status_code == 422

    pdf_b64 = base64.b64encode(b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF").decode("ascii")
    deliver_sched = client.post(
        "/internal/scheduled-reports/deliver",
        headers={"X-Cron-Secret": "super-cron-secret"},
        json={
            "organization_id": str(ORG_ID),
            "interval_days": 7,
            "send_mode": "scheduled",
            "pdf_base64": pdf_b64,
            "filename": "SpinSense-All-Branches-7d.pdf",
        },
    )
    assert deliver_sched.status_code == 200
    assert deliver_sched.json()["sent"] is True
    assert deliver_sched.json()["filename"] == "SpinSense-All-Branches-7d.pdf"
    assert len(captured_emails) == 1
    assert captured_emails[0]["attachments"][0]["content_type"] == "application/pdf"
    assert captured_emails[0]["attachments"][0]["content_bytes"].startswith(b"%PDF-1.4")
    assert "set next_due_at =" in executed_updates[0][0]

    deliver_manual = client.post(
        "/internal/scheduled-reports/deliver",
        headers={"X-Cron-Secret": "super-cron-secret"},
        json={
            "organization_id": str(ORG_ID),
            "interval_days": 30,
            "send_mode": "manual",
            "pdf_base64": pdf_b64,
        },
    )
    assert deliver_manual.status_code == 200
    assert "set next_due_at =" not in executed_updates[1][0]
