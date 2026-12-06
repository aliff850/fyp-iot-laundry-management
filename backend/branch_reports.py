"""Protected executive report generation with weighted linear health scoring and optional open-source LLM synthesis."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
import re
from typing import Any, Literal
from urllib.parse import urlparse
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
import httpx
from pydantic import BaseModel, Field, field_validator

from branch_analytics import AnalyticsPeriod, _fetch_analytics_for_branches
from branches import _membership
from onboarding import _database, _user

router = APIRouter()

ReportPeriod = Literal["week", "month", "all"]

PERIOD_LABELS: dict[ReportPeriod, str] = {
    "week": "Last 7 Days",
    "month": "Last 30 Days",
    "all": "All-Time",
}

DEFAULT_LLM_MODEL = "openai/gpt-oss-20b"
DEFAULT_LLM_TIMEOUT_SECONDS = 12.0

_SYSTEM_PROMPT = (
    "You are an operations analyst for SpinSense smart laundry. Write exactly one concise, "
    "executive paragraph (3 to 5 sentences, plain prose only, no markdown headings, no bullet points) "
    "summarizing branch or organization performance from the provided JSON metrics. "
    "You MUST cite the exact calculated health score and tier if present, refer to revenue strictly as "
    "'estimated revenue' in RM, highlight cycle volume, reliability/incidents, customer reports, "
    "and call out the leading contributor or highest-risk area when present. Never invent metrics."
)


class GenerateBranchReportRequest(BaseModel):
    branch_id: str = Field(
        "all",
        description="'all' for organization-wide report or a single branch UUID.",
    )
    period: ReportPeriod = Field(
        "month",
        description="Restricted report timeframe: 'week' (7 days), 'month' (30 days), or 'all'.",
    )
    use_llm: bool = Field(
        False,
        description="When false (default), return deterministic rule-based summary without calling external LLM.",
    )

    @field_validator("branch_id")
    @classmethod
    def normalize_branch_id(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned or cleaned.lower() == "all":
            return "all"
        try:
            return str(UUID(cleaned))
        except ValueError as exc:
            raise ValueError("branch_id must be 'all' or a valid UUID") from exc


def _resolve_report_scope(
    conn: Any,
    org_id: UUID,
    requested_branch_id: str,
) -> tuple[str, str, list[UUID], list[dict[str, Any]], int | None]:
    """Return (scope, scope_label, branch_ids, branches_meta, branch_count) within org_id."""
    if requested_branch_id == "all":
        branch_rows = conn.execute(
            "select id, name from public.branches where organization_id = %s order by name, id",
            (org_id,),
        ).fetchall()
        branch_ids = [row["id"] for row in branch_rows]
        branches_meta = [dict(row) for row in branch_rows]
        return "all", "All Branches", branch_ids, branches_meta, len(branch_ids)

    target_uuid = UUID(requested_branch_id)
    branch_row = conn.execute(
        "select id, name from public.branches where id = %s and organization_id = %s",
        (target_uuid, org_id),
    ).fetchone()
    if not branch_row:
        raise HTTPException(404, "Branch not found")
    return (
        str(branch_row["id"]),
        str(branch_row["name"] or branch_row["id"]),
        [branch_row["id"]],
        [{"id": branch_row["id"], "name": branch_row["name"]}],
        None,
    )


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _tier_for_score(score: int) -> tuple[str, str]:
    if score >= 85:
        return "healthy", "Healthy"
    if score >= 65:
        return "fair", "Fair"
    if score >= 40:
        return "needs_attention", "Needs Attention"
    return "critical", "Critical"


def compute_health_score(analytics: dict[str, Any]) -> dict[str, Any]:
    """Compute a deterministic 0-100 branch/organization health score from verified telemetry."""
    summary = analytics.get("summary") or {}
    completed_cycles = int(summary.get("completed_cycles") or 0)
    cycle_outcomes = analytics.get("cycle_outcomes") or {}
    outcomes_total = int(cycle_outcomes.get("total") or 0)
    faulted_cycles = int(cycle_outcomes.get("faulted") or 0)
    completion_rate_pct = cycle_outcomes.get("completion_rate_pct")

    incidents = analytics.get("incident_metrics") or {}
    total_incidents = int(incidents.get("total_incidents") or 0)
    critical_incidents = int(incidents.get("critical_count") or 0)
    unresolved_incidents = int(incidents.get("open_count") or 0) + int(
        incidents.get("acknowledged_count") or 0
    )
    raw_unresolved_critical = incidents.get("unresolved_critical_count")
    unresolved_critical_incidents = (
        int(raw_unresolved_critical)
        if raw_unresolved_critical is not None
        else min(critical_incidents, unresolved_incidents)
    )
    resolved_critical_incidents = max(0, critical_incidents - unresolved_critical_incidents)

    complaints = analytics.get("complaints") or {}
    total_complaints = int(complaints.get("total") or 0)
    active_complaints = int(complaints.get("active_count") or 0)

    revenue_series = analytics.get("revenue_series") or []
    total_days = max(len(revenue_series), 1)
    active_days = sum(
        1 for pt in revenue_series if float(pt.get("period_revenue_myr") or 0) > 0
    )
    if active_days == 0 and completed_cycles > 0:
        active_days = 1
    active_days_ratio = min(1.0, active_days / total_days)

    formula_summary = (
        "Weighted linear score: Incident Reliability (40%) + Customer Reports (30%) "
        "+ Cycle Completion (20%) + Operational Continuity (10%)."
    )

    if (
        outcomes_total == 0
        and completed_cycles == 0
        and total_incidents == 0
        and total_complaints == 0
    ):
        return {
            "score": None,
            "tier": "insufficient_data",
            "label": "Insufficient Data",
            "data_sufficiency": "insufficient_data",
            "formula_summary": formula_summary,
            "factors": [
                {
                    "key": "incident_reliability",
                    "label": "Incident reliability",
                    "score": None,
                    "max_score": 40,
                    "detail": "No operational activity recorded",
                },
                {
                    "key": "customer_experience",
                    "label": "Customer reports",
                    "score": None,
                    "max_score": 30,
                    "detail": "No operational activity recorded",
                },
                {
                    "key": "cycle_reliability",
                    "label": "Cycle reliability",
                    "score": None,
                    "max_score": 20,
                    "detail": "No cycles recorded",
                },
                {
                    "key": "operational_continuity",
                    "label": "Activity continuity",
                    "score": None,
                    "max_score": 10,
                    "detail": "0 active days",
                },
            ],
        }

    ops_base = float(max(completed_cycles, outcomes_total, 10))
    incident_rate_per_100 = (total_incidents / ops_base) * 100.0
    incident_penalty = (
        0.35 * min(incident_rate_per_100, 60.0)
        + 5.0 * unresolved_incidents
        + 4.0 * unresolved_critical_incidents
        + 0.4 * resolved_critical_incidents
    )
    incident_score = round(_clamp(40.0 - incident_penalty, 0.0, 40.0), 1)

    complaint_rate_per_100 = (total_complaints / ops_base) * 100.0
    complaint_penalty = (
        0.35 * min(complaint_rate_per_100, 50.0)
        + 4.0 * active_complaints
    )
    complaint_score = round(_clamp(30.0 - complaint_penalty, 0.0, 30.0), 1)

    if outcomes_total > 0 and completion_rate_pct is not None:
        raw_cycle = 20.0 * (float(completion_rate_pct) / 100.0) - 1.5 * faulted_cycles
        cycle_score = round(_clamp(raw_cycle, 0.0, 20.0), 1)
        cycle_detail = f"{float(completion_rate_pct):.1f}% completion ({faulted_cycles} faulted)"
    else:
        cycle_score = 0.0
        cycle_detail = "No completed or outcome-tracked cycles"

    activity_score = round(_clamp(10.0 * min(1.0, active_days_ratio / 0.70), 0.0, 10.0), 1)
    total_score = int(
        round(
            _clamp(
                incident_score + complaint_score + cycle_score + activity_score,
                0.0,
                100.0,
            )
        )
    )
    tier, tier_label = _tier_for_score(total_score)

    return {
        "score": total_score,
        "tier": tier,
        "label": tier_label,
        "data_sufficiency": "sufficient",
        "formula_summary": formula_summary,
        "factors": [
            {
                "key": "incident_reliability",
                "label": "Incident reliability",
                "score": incident_score,
                "max_score": 40,
                "detail": f"{total_incidents} total ({critical_incidents} critical, {unresolved_incidents} unresolved)",
            },
            {
                "key": "customer_experience",
                "label": "Customer reports",
                "score": complaint_score,
                "max_score": 30,
                "detail": f"{total_complaints} total ({active_complaints} active)",
            },
            {
                "key": "cycle_reliability",
                "label": "Cycle reliability",
                "score": cycle_score,
                "max_score": 20,
                "detail": cycle_detail,
            },
            {
                "key": "operational_continuity",
                "label": "Activity continuity",
                "score": activity_score,
                "max_score": 10,
                "detail": f"{active_days}/{total_days} active days",
            },
        ],
    }


def _extract_llm_facts(
    *,
    organization_name: str,
    scope: str,
    scope_label: str,
    period: ReportPeriod,
    analytics: dict[str, Any],
    health: dict[str, Any],
) -> dict[str, Any]:
    """Build strictly aggregated, PII-free telemetry facts for LLM prompt grounding."""
    summary = analytics.get("summary") or {}
    incidents = analytics.get("incident_metrics") or {}
    complaints = analytics.get("complaints") or {}
    cycle_outcomes = analytics.get("cycle_outcomes") or {}
    hourly = analytics.get("hourly_demand") or []
    programs = analytics.get("program_breakdown") or []
    branch_breakdown = analytics.get("branch_breakdown") or []
    branch_reliability = analytics.get("branch_reliability") or []
    machines = analytics.get("machines") or []

    peak_hour_label = None
    peak_hour_cycles = 0
    for pt in hourly:
        cnt = int(pt.get("completed_cycles") or 0)
        if cnt > peak_hour_cycles:
            peak_hour_cycles = cnt
            peak_hour_label = pt.get("hour_label")

    top_program = None
    if programs:
        top_program = {
            "label": programs[0].get("label"),
            "completed_cycles": programs[0].get("completed_cycles"),
            "share_pct": programs[0].get("share_pct"),
        }

    top_complaint_category = None
    categories = complaints.get("categories") or []
    if categories:
        top_cat = max(categories, key=lambda c: int(c.get("count") or 0))
        if int(top_cat.get("count") or 0) > 0:
            top_complaint_category = f"{top_cat.get('label')} ({top_cat.get('count')})"

    facts: dict[str, Any] = {
        "organization_name": organization_name,
        "scope": "All Branches" if scope == "all" else scope_label,
        "timeframe": PERIOD_LABELS[period],
        "health_score_pct": health.get("score"),
        "health_tier": health.get("label"),
        "estimated_revenue_myr": summary.get("estimated_revenue_myr", "0.00"),
        "completed_cycles": int(summary.get("completed_cycles") or 0),
        "running_minutes": summary.get("running_minutes", 0),
        "completion_rate_pct": cycle_outcomes.get("completion_rate_pct"),
        "faulted_cycles": int(cycle_outcomes.get("faulted") or 0),
        "peak_hour_myt": peak_hour_label,
        "top_program": top_program,
        "incidents": {
            "total": int(incidents.get("total_incidents") or 0),
            "critical": int(incidents.get("critical_count") or 0),
            "unresolved": int(incidents.get("open_count") or 0)
            + int(incidents.get("acknowledged_count") or 0),
            "machine": int(incidents.get("machine_count") or 0),
            "lpg": int(incidents.get("lpg_count") or 0),
            "avg_resolve_minutes": incidents.get("avg_resolve_minutes"),
        },
        "customer_reports": {
            "total": int(complaints.get("total") or 0),
            "active": int(complaints.get("active_count") or 0),
            "resolved": int(complaints.get("resolved_count") or 0),
            "top_category": top_complaint_category,
        },
    }

    if scope == "all":
        if branch_breakdown:
            facts["top_revenue_branch"] = {
                "branch_name": branch_breakdown[0].get("branch_name"),
                "estimated_revenue_myr": branch_breakdown[0].get("estimated_revenue_myr"),
                "completed_cycles": branch_breakdown[0].get("completed_cycles"),
            }
        if branch_reliability and int(branch_reliability[0].get("total_incidents") or 0) > 0:
            facts["highest_incident_branch"] = {
                "branch_name": branch_reliability[0].get("branch_name"),
                "total_incidents": branch_reliability[0].get("total_incidents"),
                "unresolved_incidents": branch_reliability[0].get("unresolved_incidents"),
            }
    else:
        worst_machine = max(
            machines,
            key=lambda m: int(m.get("breakdown_count") or 0),
            default=None,
        )
        if worst_machine and int(worst_machine.get("breakdown_count") or 0) > 0:
            facts["highest_breakdown_machine"] = {
                "label": worst_machine.get("label") or worst_machine.get("source_id"),
                "breakdown_count": int(worst_machine.get("breakdown_count") or 0),
            }

    return facts


def build_fallback_narrative(facts: dict[str, Any]) -> str:
    """Build a deterministic single-paragraph executive summary from verified facts."""
    scope = facts["scope"]
    timeframe = facts["timeframe"].lower()
    score = facts.get("health_score_pct")
    tier = facts.get("health_tier") or "Unknown"
    revenue = facts.get("estimated_revenue_myr") or "0.00"
    cycles = facts.get("completed_cycles") or 0
    inc = facts.get("incidents") or {}
    comp = facts.get("customer_reports") or {}

    if score is None:
        return (
            f"During the {timeframe} window for {scope}, no completed cycles, incidents, or customer "
            "reports were recorded, so a health percentage score is currently unavailable. "
            f"Estimated revenue stands at RM {revenue} across 0 completed cycles; verify gateway connectivity "
            "or select a broader timeframe to evaluate operational performance."
        )

    opening = (
        f"During the {timeframe} period, {scope} recorded an overall health score of {score}% ({tier}), "
        f"generating RM {revenue} in estimated revenue across {cycles} completed cycles."
    )

    highlights: list[str] = []
    top_program = facts.get("top_program")
    if top_program and top_program.get("label"):
        share = top_program.get("share_pct")
        share_text = f" ({share:.1f}% share)" if isinstance(share, (int, float)) else ""
        highlights.append(f"The most selected program was {top_program['label']}{share_text}")
    top_branch = facts.get("top_revenue_branch")
    if top_branch and top_branch.get("branch_name") and int(top_branch.get("completed_cycles") or 0) > 0:
        highlights.append(
            f"{top_branch['branch_name']} led branch output at RM {top_branch['estimated_revenue_myr']}"
        )
    mid = f"{'; '.join(highlights)}." if highlights else ""

    inc_total = int(inc.get("total") or 0)
    inc_unresolved = int(inc.get("unresolved") or 0)
    inc_critical = int(inc.get("critical") or 0)
    comp_total = int(comp.get("total") or 0)
    comp_active = int(comp.get("active") or 0)

    risk_clause = (
        f"Operations logged {inc_total} incidents ({inc_critical} critical, {inc_unresolved} unresolved) "
        f"and {comp_total} customer reports ({comp_active} active)."
    )

    extra_attention = ""
    worst_branch = facts.get("highest_incident_branch")
    worst_machine = facts.get("highest_breakdown_machine")
    if worst_branch:
        extra_attention = (
            f" {worst_branch['branch_name']} accounted for the highest incident volume "
            f"({worst_branch['total_incidents']} incidents)."
        )
    elif worst_machine:
        extra_attention = (
            f" {worst_machine['label']} recorded the most breakdowns "
            f"({worst_machine['breakdown_count']})."
        )

    return " ".join(part for part in (opening, mid, risk_clause + extra_attention) if part).strip()


def _sanitize_llm_paragraph(text: str) -> str | None:
    cleaned = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", (text or "").strip())
    cleaned = re.sub(r"^\s*[-*•#]+\s+", "", cleaned, flags=re.MULTILINE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) < 20:
        return None
    return cleaned


def _llm_settings() -> tuple[str | None, str | None, str, float, str | None]:
    """Return (base_url, api_key, model, timeout_seconds, misconfig_reason)."""
    raw_base = (os.getenv("REPORT_LLM_API_BASE_URL") or "").strip().rstrip("/")
    api_key = (os.getenv("REPORT_LLM_API_KEY") or "").strip() or None
    model = (os.getenv("REPORT_LLM_MODEL") or DEFAULT_LLM_MODEL).strip() or DEFAULT_LLM_MODEL

    raw_timeout = (os.getenv("REPORT_LLM_TIMEOUT_SECONDS") or "").strip()
    timeout_seconds = DEFAULT_LLM_TIMEOUT_SECONDS
    if raw_timeout:
        try:
            timeout_seconds = _clamp(float(raw_timeout), 3.0, 30.0)
        except ValueError:
            timeout_seconds = DEFAULT_LLM_TIMEOUT_SECONDS

    if not raw_base:
        return None, api_key, model, timeout_seconds, "not_configured"

    parsed = urlparse(raw_base)
    host = (parsed.hostname or "").lower()
    is_local = host in {"localhost", "127.0.0.1", "::1"}
    if parsed.scheme not in {"https", "http"} or (parsed.scheme == "http" and not is_local):
        return None, api_key, model, timeout_seconds, "invalid_endpoint"
    if not is_local and not api_key:
        return None, api_key, model, timeout_seconds, "not_configured"

    return raw_base, api_key, model, timeout_seconds, None


def synthesize_report_narrative(facts: dict[str, Any]) -> dict[str, Any]:
    """Generate a single-paragraph executive summary via OpenAI-compatible open-source LLM or deterministic fallback."""
    base_url, api_key, model, timeout_seconds, config_reason = _llm_settings()
    fallback_summary = build_fallback_narrative(facts)

    if config_reason or not base_url:
        return {
            "summary": fallback_summary,
            "source": "rule_based_fallback",
            "model": None,
            "fallback_reason": config_reason or "not_configured",
        }

    headers: dict[str, str] = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    payload: dict[str, Any] = {
        "model": model,
        "temperature": 0.2,
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": json.dumps(facts, ensure_ascii=True)},
        ],
    }
    lower_model = model.lower()
    lower_base = base_url.lower()
    if "gpt-oss" in lower_model or "api.groq.com" in lower_base:
        payload["max_completion_tokens"] = 1024
        if "gpt-oss" in lower_model:
            payload["reasoning_effort"] = "low"
    else:
        payload["max_tokens"] = 600

    try:
        with httpx.Client(timeout=timeout_seconds) as client:
            response = client.post(
                f"{base_url}/chat/completions",
                headers=headers,
                json=payload,
            )
        if response.status_code != 200:
            fallback_reason = f"upstream_http_{response.status_code}"
            try:
                err_body = response.json()
                err_code = (
                    err_body.get("error", {}).get("code")
                    if isinstance(err_body, dict) and isinstance(err_body.get("error"), dict)
                    else None
                )
                if err_code == "model_not_found":
                    fallback_reason = "model_not_found"
            except (ValueError, TypeError):
                pass
            return {
                "summary": fallback_summary,
                "source": "rule_based_fallback",
                "model": model,
                "fallback_reason": fallback_reason,
            }
        data = response.json()
        choices = data.get("choices") or []
        raw_content = (
            choices[0].get("message", {}).get("content")
            if choices and isinstance(choices[0], dict)
            else None
        )
        cleaned = _sanitize_llm_paragraph(raw_content or "")
        if not cleaned:
            return {
                "summary": fallback_summary,
                "source": "rule_based_fallback",
                "model": model,
                "fallback_reason": "empty_response",
            }
        return {
            "summary": cleaned,
            "source": "llm",
            "model": str(data.get("model") or model),
            "fallback_reason": None,
        }
    except httpx.TimeoutException:
        return {
            "summary": fallback_summary,
            "source": "rule_based_fallback",
            "model": model,
            "fallback_reason": "timeout",
        }
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return {
            "summary": fallback_summary,
            "source": "rule_based_fallback",
            "model": model,
            "fallback_reason": "upstream_error",
        }


@router.post("/organization/reports/generate")
def generate_organization_report(
    body: GenerateBranchReportRequest,
    user=Depends(_user),
):
    now_utc = datetime.now(timezone.utc)
    period: AnalyticsPeriod = body.period

    with _database(read_only=True) as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active" or member["role"] != "owner":
            raise HTTPException(
                403,
                "Only active organization owners may generate executive reports",
            )
        org_id = member["organization_id"]
        org_row = conn.execute(
            "select name from public.organizations where id = %s",
            (org_id,),
        ).fetchone()
        organization_name = str(
            (org_row or {}).get("name")
            or member.get("organization_name")
            or "SpinSense Organization"
        )

        scope, scope_label, branch_ids, branches_meta, branch_count = _resolve_report_scope(
            conn,
            org_id,
            body.branch_id,
        )
        analytics = _fetch_analytics_for_branches(
            conn=conn,
            org_id=org_id,
            branch_ids=branch_ids,
            period=period,  # type: ignore[arg-type]
            branch_id_label=scope,
            branch_count=branch_count,
            now_utc=now_utc,
            branches=branches_meta,
        )

    health = compute_health_score(analytics)
    facts = _extract_llm_facts(
        organization_name=organization_name,
        scope=scope,
        scope_label=scope_label,
        period=body.period,
        analytics=analytics,
        health=health,
    )
    if body.use_llm:
        narrative = synthesize_report_narrative(facts)
    else:
        narrative = {
            "summary": build_fallback_narrative(facts),
            "source": "rule_based",
            "model": None,
            "fallback_reason": None,
        }

    return {
        "organization_name": organization_name,
        "scope": scope,
        "scope_label": scope_label,
        "period": body.period,
        "period_label": PERIOD_LABELS[body.period],
        "generated_at": now_utc.isoformat(),
        "health": health,
        "narrative": narrative,
        "analytics": analytics,
    }
