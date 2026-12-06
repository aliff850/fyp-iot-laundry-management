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
