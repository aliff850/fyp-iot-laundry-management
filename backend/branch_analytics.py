"""Protected cloud branch overview analytics aligned with Pi 5 overview semantics."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import math
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException

from branches import _authorize_branch_access, _membership
from onboarding import _database, _user

router = APIRouter()

MYT_ZONE = ZoneInfo("Asia/Kuala_Lumpur")
AnalyticsPeriod = Literal["day", "week", "biweek", "month", "all"]
PERIOD_DAYS: dict[str, int] = {"day": 1, "week": 7, "biweek": 14, "month": 30}


def _finite_non_negative(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(numeric) or numeric < 0.0:
        return None
    return numeric


def _format_program_label(program_id: str) -> str:
    cleaned = program_id.strip().replace("_", " ").replace("-", " ")
    return cleaned.title() if cleaned else "Unspecified"


def _analytics_time_buckets(
    period: AnalyticsPeriod,
    now_utc: datetime | None = None,
    earliest_local_date: date | None = None,
) -> tuple[Literal["hour", "day"], datetime, list[dict[str, str]], ZoneInfo]:
    """Return (granularity, start_utc_aware, ordered_buckets, local_zone) for day|week|month|all."""
    current_utc = now_utc or datetime.now(timezone.utc)
    if current_utc.tzinfo is None:
        current_utc = current_utc.replace(tzinfo=timezone.utc)
    now_local = current_utc.astimezone(MYT_ZONE)
    today = now_local.date()

    if period == "day":
        first_local = datetime.combine(today, datetime.min.time(), MYT_ZONE)
        buckets = [
            {"bucket": f"{today.isoformat()}T{hour:02d}:00", "label": f"{hour:02d}:00"}
            for hour in range(now_local.hour + 1)
        ]
        granularity: Literal["hour", "day"] = "hour"
    elif period == "all":
        first_day = (
            earliest_local_date
            if earliest_local_date is not None and earliest_local_date <= today
            else today
        )
        total_days = min((today - first_day).days + 1, 3650)
        first_day = today - timedelta(days=total_days - 1)
        first_local = datetime.combine(first_day, datetime.min.time(), MYT_ZONE)
        buckets = [
            {
                "bucket": (first_day + timedelta(days=offset)).isoformat(),
                "label": (first_day + timedelta(days=offset)).strftime("%d %b"),
            }
            for offset in range(total_days)
        ]
        granularity = "day"
    else:
        days = PERIOD_DAYS[period]
        first_day = today - timedelta(days=days - 1)
        first_local = datetime.combine(first_day, datetime.min.time(), MYT_ZONE)
        buckets = [
            {
                "bucket": (first_day + timedelta(days=offset)).isoformat(),
                "label": (first_day + timedelta(days=offset)).strftime("%d %b"),
            }
            for offset in range(days)
        ]
        granularity = "day"

    return granularity, first_local.astimezone(timezone.utc), buckets, MYT_ZONE


def _as_utc_dt(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
    if isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
            return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
        except ValueError:
            return None
    return None


def _bucket_key_for_dt(dt: Any, granularity: Literal["hour", "day"], zone: ZoneInfo) -> str | None:
    aware = _as_utc_dt(dt)
    if aware is None:
        return None
    local_dt = aware.astimezone(zone)
    if granularity == "hour":
        return f"{local_dt.date().isoformat()}T{local_dt.hour:02d}:00"
    return local_dt.date().isoformat()


def _aggregate_incident_metrics(
    incident_rows: list[dict[str, Any]],
    buckets: list[dict[str, str]],
    granularity: Literal["hour", "day"],
    zone: ZoneInfo,
) -> dict[str, Any]:
    """Aggregate deduplicated incident totals, MTTA/MTTR durations, and severity buckets."""
    bucket_stats: dict[str, dict[str, int]] = {
        entry["bucket"]: {"total": 0, "warning": 0, "critical": 0, "resolved": 0}
        for entry in buckets
    }
    seen_ids: set[str] = set()
    total_incidents = 0
    open_count = 0
    acknowledged_count = 0
    resolved_count = 0
    warning_count = 0
    critical_count = 0
    unresolved_critical_count = 0
    machine_count = 0
    lpg_count = 0
    ack_durations_min: list[float] = []
    resolve_durations_min: list[float] = []

    for row in incident_rows:
        if str(row.get("condition_key") or "").strip().lower() == "lpg_fuel":
            continue
        raw_id = row.get("id")
        if raw_id is None:
            continue
        inc_id = str(raw_id).strip()
        if not inc_id or inc_id in seen_ids:
            continue

        opened_dt = _as_utc_dt(row.get("opened_at"))
        bucket_key = _bucket_key_for_dt(opened_dt, granularity, zone)
        if opened_dt is None or bucket_key not in bucket_stats:
            continue

        seen_ids.add(inc_id)
        total_incidents += 1

        workflow_state = str(row.get("workflow_state") or "open").strip().lower()
        if workflow_state == "open":
            open_count += 1
        elif workflow_state == "acknowledged":
            acknowledged_count += 1
        elif workflow_state == "resolved":
            resolved_count += 1

        severity = str(row.get("severity") or "").strip().lower()
        if severity == "critical":
            critical_count += 1
            bucket_stats[bucket_key]["critical"] += 1
            if workflow_state in ("open", "acknowledged"):
                unresolved_critical_count += 1
        elif severity == "warning":
            warning_count += 1
            bucket_stats[bucket_key]["warning"] += 1

        domain = str(row.get("domain") or "").strip().lower()
        if domain == "machine":
            machine_count += 1
        elif domain == "lpg":
            lpg_count += 1

        bucket_stats[bucket_key]["total"] += 1
        if workflow_state == "resolved":
            bucket_stats[bucket_key]["resolved"] += 1

        ack_dt = _as_utc_dt(row.get("acknowledged_at"))
        if ack_dt is not None and ack_dt >= opened_dt:
            ack_durations_min.append((ack_dt - opened_dt).total_seconds() / 60.0)

        res_dt = _as_utc_dt(row.get("resolved_at"))
        if workflow_state == "resolved" and res_dt is not None and res_dt >= opened_dt:
            resolve_durations_min.append((res_dt - opened_dt).total_seconds() / 60.0)

    return {
        "total_incidents": total_incidents,
        "open_count": open_count,
        "acknowledged_count": acknowledged_count,
        "resolved_count": resolved_count,
        "warning_count": warning_count,
        "critical_count": critical_count,
        "unresolved_critical_count": unresolved_critical_count,
        "machine_count": machine_count,
        "lpg_count": lpg_count,
        "avg_acknowledge_minutes": round(sum(ack_durations_min) / len(ack_durations_min), 1)
        if ack_durations_min
        else None,
        "avg_resolve_minutes": round(sum(resolve_durations_min) / len(resolve_durations_min), 1)
        if resolve_durations_min
        else None,
        "ack_sample_count": len(ack_durations_min),
        "resolve_sample_count": len(resolve_durations_min),
        "series": [
            {
                "bucket": entry["bucket"],
                "label": entry["label"],
                **bucket_stats[entry["bucket"]],
            }
            for entry in buckets
        ],
    }


COMPLAINT_CATEGORIES: list[tuple[str, str]] = [
    ("payment_qr", "Payment / QR"),
    ("wont_start", "Won't Start"),
    ("door_lock", "Door Lock"),
    ("stopped_or_faulted", "Stopped / Faulted"),
    ("wash_dry_result", "Wash / Dry Result"),
    ("cleanliness", "Cleanliness"),
    ("other", "Other"),
]
COMPLAINT_CATEGORY_LABELS: dict[str, str] = dict(COMPLAINT_CATEGORIES)


def _aggregate_customer_complaints(
    report_rows: list[dict[str, Any]],
    *,
    buckets: list[dict[str, str]],
    granularity: str,
    zone: ZoneInfo,
) -> dict[str, Any]:
    """Aggregate customer reports into total/active/resolved counts and per-bucket category counts."""
    bucket_keys = {entry["bucket"] for entry in buckets}
    bucket_totals: dict[str, int] = {entry["bucket"]: 0 for entry in buckets}
    bucket_by_category: dict[str, dict[str, int]] = {entry["bucket"]: {} for entry in buckets}
    category_totals: dict[str, int] = {}

    total = 0
    active_count = 0
    resolved_count = 0
    dismissed_count = 0

    for row in report_rows:
        created_dt = _as_utc_dt(row.get("created_at"))
        if created_dt is None:
            continue
        bucket_key = _bucket_key_for_dt(created_dt, granularity, zone)
        if bucket_key not in bucket_keys:
            continue

        total += 1
        status = str(row.get("status") or "").strip().lower()
        if status in ("received", "investigating"):
            active_count += 1
        elif status == "resolved":
            resolved_count += 1
        elif status == "dismissed":
            dismissed_count += 1

        raw_cat = str(row.get("category") or "other").strip().lower()
        category = raw_cat if raw_cat in COMPLAINT_CATEGORY_LABELS else "other"

        bucket_totals[bucket_key] += 1
        bucket_by_category[bucket_key][category] = bucket_by_category[bucket_key].get(category, 0) + 1
        category_totals[category] = category_totals.get(category, 0) + 1

    categories_out: list[dict[str, Any]] = [
        {
            "category": cat_id,
            "label": label,
            "count": category_totals[cat_id],
        }
        for cat_id, label in COMPLAINT_CATEGORIES
        if category_totals.get(cat_id, 0) > 0
    ]

    return {
        "implemented": True,
        "source": "customer_reports",
        "total": total,
        "active_count": active_count,
        "resolved_count": resolved_count,
        "dismissed_count": dismissed_count,
        "categories": categories_out,
        "series": [
            {
                "bucket": entry["bucket"],
                "label": entry["label"],
                "count": bucket_totals[entry["bucket"]],
                "by_category": dict(bucket_by_category[entry["bucket"]]),
            }
            for entry in buckets
        ],
    }


def _resolve_program_labels(
    machines: list[dict[str, Any]],
    program_ids: set[str],
) -> list[dict[str, str]]:
    """Build deterministic [{program_id, label}] preferring saved machine program catalogs."""
    catalog_names: dict[str, str] = {}
    for machine in machines:
        state_payload = machine.get("state_payload")
        if not isinstance(state_payload, dict):
            continue
        programs = state_payload.get("programs")
        if not isinstance(programs, dict):
            continue
        for pid, entry in programs.items():
            if (
                isinstance(pid, str)
                and isinstance(entry, dict)
                and isinstance(entry.get("name"), str)
                and entry["name"].strip()
            ):
                catalog_names.setdefault(pid, entry["name"].strip())

    def sort_key(pid: str) -> tuple[int, str]:
        return (
            0 if pid == "quick" else 1 if pid == "standard" else 2,
            catalog_names.get(pid) or _format_program_label(pid),
        )

    return [
        {
            "program_id": pid,
            "label": catalog_names.get(pid) or _format_program_label(pid),
        }
        for pid in sorted(program_ids, key=sort_key)
    ]


def _local_hour_for_dt(dt: Any, zone: ZoneInfo) -> int | None:
    if not isinstance(dt, datetime):
        return None
    aware = dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt
    return aware.astimezone(zone).hour


def _build_branch_breakdown(
    machine_stats: dict[tuple[str, str], dict[str, Any]],
    total_revenue: Decimal,
    branches: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    rollup: dict[str, dict[str, Any]] = {}
    for branch in branches or []:
        bid = str(branch.get("id") or "")
        if not bid:
            continue
        rollup[bid] = {
            "branch_id": bid,
            "branch_name": branch.get("name") or bid,
            "completed_cycles": 0,
            "running_seconds": 0,
            "estimated_revenue_myr": Decimal("0.00"),
        }

    for (m_branch, _sid), item in machine_stats.items():
        target = rollup.setdefault(
            m_branch,
            {
                "branch_id": m_branch,
                "branch_name": item.get("branch_name") or m_branch,
                "completed_cycles": 0,
                "running_seconds": 0,
                "estimated_revenue_myr": Decimal("0.00"),
            },
        )
        if item.get("branch_name") and target["branch_name"] == m_branch:
            target["branch_name"] = item["branch_name"]
        target["completed_cycles"] += item["completed_cycles"]
        target["running_seconds"] += item["running_seconds"]
        target["estimated_revenue_myr"] += item["estimated_revenue_myr"]

    rows: list[dict[str, Any]] = []
    for entry in rollup.values():
        rev = entry["estimated_revenue_myr"]
        share = round(float(rev / total_revenue * 100), 1) if total_revenue > 0 else None
        rows.append({
            "branch_id": entry["branch_id"],
            "branch_name": entry["branch_name"],
            "completed_cycles": entry["completed_cycles"],
            "running_seconds": entry["running_seconds"],
            "running_minutes": round(entry["running_seconds"] / 60.0, 1),
            "estimated_revenue_myr": str(rev.quantize(Decimal("0.01"))),
            "revenue_share_pct": share,
        })

    rows.sort(
        key=lambda item: (
            -Decimal(item["estimated_revenue_myr"]),
            -item["completed_cycles"],
            str(item["branch_name"]).lower(),
        )
    )
    return rows


def _build_branch_reliability_breakdown(
    incident_rows: list[dict[str, Any]],
    *,
    branches: list[dict[str, Any]] | None,
    machines: list[dict[str, Any]],
    lpg_nodes: list[dict[str, Any]],
    buckets: list[dict[str, str]],
    granularity: Literal["hour", "day"],
    zone: ZoneInfo,
) -> list[dict[str, Any]]:
    bucket_keys = {entry["bucket"] for entry in buckets}
    rollup: dict[str, dict[str, Any]] = {}

    def ensure_branch(bid: str, name: str | None = None) -> dict[str, Any]:
        entry = rollup.setdefault(
            bid,
            {
                "branch_id": bid,
                "branch_name": name or bid,
                "machine_incidents": 0,
                "lpg_incidents": 0,
                "total_incidents": 0,
                "unresolved_incidents": 0,
            },
        )
        if name and entry["branch_name"] == bid:
            entry["branch_name"] = name
        return entry

    for branch in branches or []:
        bid = str(branch.get("id") or "").strip()
        if bid:
            ensure_branch(bid, branch.get("name"))
    for row in [*machines, *lpg_nodes]:
        bid = str(row.get("branch_id") or "").strip()
        if bid:
            ensure_branch(bid, row.get("branch_name"))

    seen_ids: set[str] = set()
    for row in incident_rows:
        if str(row.get("condition_key") or "").strip().lower() == "lpg_fuel":
            continue
        raw_id = row.get("id")
        if raw_id is None:
            continue
        inc_id = str(raw_id).strip()
        if not inc_id or inc_id in seen_ids:
            continue
        opened_dt = _as_utc_dt(row.get("opened_at"))
        if opened_dt is None or _bucket_key_for_dt(opened_dt, granularity, zone) not in bucket_keys:
            continue
        seen_ids.add(inc_id)
        bid = str(row.get("branch_id") or "").strip()
        if not bid:
            continue
        target = ensure_branch(bid)
        domain = str(row.get("domain") or "").strip().lower()
        if domain == "machine":
            target["machine_incidents"] += 1
        elif domain == "lpg":
            target["lpg_incidents"] += 1
        target["total_incidents"] += 1
        workflow_state = str(row.get("workflow_state") or "open").strip().lower()
        if workflow_state in ("open", "acknowledged"):
            target["unresolved_incidents"] += 1

    rows = list(rollup.values())
    rows.sort(
        key=lambda item: (
            -item["total_incidents"],
            -item["unresolved_incidents"],
            str(item["branch_name"]).lower(),
        )
    )
    return rows


def _cycle_alloc_key(row: dict[str, Any]) -> tuple[str, str]:
    return (str(row.get("gateway_id") or ""), str(row.get("cycle_id") or ""))


def _earliest_local_date(
    cycle_rows: list[dict[str, Any]],
    daily_runtime_rows: list[dict[str, Any]],
    telemetry_rows: list[dict[str, Any]],
    incident_rows: list[dict[str, Any]] | None,
    zone: ZoneInfo,
    customer_report_rows: list[dict[str, Any]] | None = None,
) -> date | None:
    earliest: date | None = None

    def consider(candidate: date | None) -> None:
        nonlocal earliest
        if candidate is None:
            return
        if earliest is None or candidate < earliest:
            earliest = candidate

    for row in cycle_rows:
        dt = _as_utc_dt(row.get("finished_at"))
        if dt is not None:
            consider(dt.astimezone(zone).date())
    for row in daily_runtime_rows:
        raw = row.get("local_date")
        if isinstance(raw, date) and not isinstance(raw, datetime):
            consider(raw)
        elif isinstance(raw, str) and raw.strip():
            try:
                consider(date.fromisoformat(raw.strip()[:10]))
            except ValueError:
                pass
    for row in telemetry_rows:
        dt = _as_utc_dt(row.get("effective_at"))
        if dt is not None:
            consider(dt.astimezone(zone).date())
    for row in incident_rows or []:
        dt = _as_utc_dt(row.get("opened_at"))
        if dt is not None:
            consider(dt.astimezone(zone).date())
    for row in customer_report_rows or []:
        dt = _as_utc_dt(row.get("created_at"))
        if dt is not None:
            consider(dt.astimezone(zone).date())

    return earliest


def aggregate_branch_overview_analytics(
    branch_id: str,
    period: AnalyticsPeriod,
    machines: list[dict[str, Any]],
    lpg_nodes: list[dict[str, Any]],
    cycle_rows: list[dict[str, Any]],
    daily_runtime_rows: list[dict[str, Any]],
    telemetry_rows: list[dict[str, Any]],
    now_utc: datetime | None = None,
    branch_count: int | None = None,
    branches: list[dict[str, Any]] | None = None,
    incident_rows: list[dict[str, Any]] | None = None,
    customer_report_rows: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Aggregate machine metrics, branch/program breakdowns, reliability, hourly demand, revenue, and gas PPM."""
    earliest_date = (
        _earliest_local_date(
            cycle_rows,
            daily_runtime_rows,
            telemetry_rows,
            incident_rows,
            MYT_ZONE,
            customer_report_rows=customer_report_rows,
        )
        if period == "all"
        else None
    )
    granularity, _start_utc, buckets, zone = _analytics_time_buckets(
        period,
        now_utc=now_utc,
        earliest_local_date=earliest_date,
    )
    bucket_keys = {entry["bucket"] for entry in buckets}
    first_day_str = buckets[0]["bucket"][:10] if buckets else ""

    machine_stats: dict[tuple[str, str], dict[str, Any]] = {}
    for m in machines:
        m_branch = str(m.get("branch_id") or branch_id)
        key = (m_branch, m["source_id"])
        entry: dict[str, Any] = {
            "source_id": m["source_id"],
            "label": m.get("label") or m["source_id"],
            "device_type": m.get("device_type") or "washer",
            "completed_cycles": 0,
            "running_seconds": 0,
            "estimated_revenue_myr": Decimal("0.00"),
            "breakdown_count": 0,
            "cycles_by_program": {},
        }
        if m.get("branch_id") is not None:
            entry["branch_id"] = str(m["branch_id"])
        if m.get("branch_name") is not None:
            entry["branch_name"] = m["branch_name"]
        machine_stats[key] = entry

    allocations: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for alloc in daily_runtime_rows:
        allocations.setdefault(_cycle_alloc_key(alloc), []).append(alloc)

    observed_program_ids: set[str] = set()
    revenue_by_bucket: dict[str, Decimal] = {entry["bucket"]: Decimal("0.00") for entry in buckets}
    program_totals: dict[str, dict[str, Any]] = {}
    outcomes_count: dict[str, int] = {"completed": 0, "stopped": 0, "faulted": 0, "interrupted": 0}
    hourly_buckets: dict[int, dict[str, Any]] = {
        hour: {"completed_cycles": 0, "estimated_revenue_myr": Decimal("0.00")}
        for hour in range(24)
    }

    for row in cycle_rows:
        source_id = row.get("source_id")
        if not isinstance(source_id, str):
            continue
        c_branch = str(row.get("branch_id") or branch_id)
        machine_key = (c_branch, source_id)
        if machine_key not in machine_stats:
            continue
        target = machine_stats[machine_key]
        bucket_key = _bucket_key_for_dt(row.get("finished_at"), granularity, zone)

        if bucket_key in bucket_keys:
            outcome = row.get("outcome")
            if isinstance(outcome, str) and outcome in outcomes_count:
                outcomes_count[outcome] += 1
            if outcome == "completed":
                raw_price = row.get("price_myr")
                price = raw_price if isinstance(raw_price, Decimal) else Decimal(str(raw_price or "0.00"))
                raw_pid = row.get("program_id")
                pid = raw_pid.strip() if isinstance(raw_pid, str) and raw_pid.strip() else "unspecified"
                observed_program_ids.add(pid)
                target["cycles_by_program"][pid] = target["cycles_by_program"].get(pid, 0) + 1
                target["completed_cycles"] += 1
                target["estimated_revenue_myr"] += price
                revenue_by_bucket[bucket_key] += price

                prog_entry = program_totals.setdefault(
                    pid, {"completed_cycles": 0, "estimated_revenue_myr": Decimal("0.00")}
                )
                prog_entry["completed_cycles"] += 1
                prog_entry["estimated_revenue_myr"] += price

                local_hour = _local_hour_for_dt(row.get("finished_at"), zone)
                if local_hour is not None:
                    hourly_buckets[local_hour]["completed_cycles"] += 1
                    hourly_buckets[local_hour]["estimated_revenue_myr"] += price

        cycle_allocs = allocations.get(_cycle_alloc_key(row))
        if cycle_allocs:
            for alloc in cycle_allocs:
                if str(alloc["local_date"]) >= first_day_str:
                    target["running_seconds"] += int(alloc.get("running_seconds") or 0)
        else:
            target["running_seconds"] += int(row.get("running_seconds") or 0)

    running_total = Decimal("0.00")
    revenue_series: list[dict[str, str]] = []
    for entry in buckets:
        period_rev = revenue_by_bucket[entry["bucket"]]
        running_total += period_rev
        revenue_series.append({
            "bucket": entry["bucket"],
            "label": entry["label"],
            "period_revenue_myr": str(period_rev.quantize(Decimal("0.01"))),
            "cumulative_revenue_myr": str(running_total.quantize(Decimal("0.01"))),
        })

    lpg_by_key: dict[tuple[str, str], dict[str, Any]] = {}
    lpg_labels: dict[tuple[str, str], str] = {}
    calibrated_node_keys_seen: set[tuple[str, str]] = set()
    node_totals: dict[tuple[str, str], list[float]] = {}
    for node in lpg_nodes:
        n_branch = str(node.get("branch_id") or branch_id)
        key = (n_branch, node["source_id"])
        lpg_by_key[key] = node
        lpg_labels[key] = node.get("label") or node["source_id"]
        if node.get("calibrated") is True:
            calibrated_node_keys_seen.add(key)
        node_totals[key] = [0.0, 0]

    bucket_node_sums: dict[str, dict[tuple[str, str], list[float]]] = {entry["bucket"]: {} for entry in buckets}

    for row in telemetry_rows:
        source_id = row.get("source_id")
        if not isinstance(source_id, str):
            continue
        t_branch = str(row.get("branch_id") or branch_id)
        node_key = (t_branch, source_id)
        if node_key not in lpg_by_key:
            continue
        if "sum_ppm" in row and "sample_count" in row:
            cnt = int(row.get("sample_count") or 0)
            sum_ppm = _finite_non_negative(row.get("sum_ppm"))
            if cnt <= 0 or sum_ppm is None:
                continue
            calibrated_node_keys_seen.add(node_key)
            bucket_key = _bucket_key_for_dt(row.get("effective_at"), granularity, zone)
            if bucket_key not in bucket_keys:
                continue
            node_acc = bucket_node_sums[bucket_key].setdefault(node_key, [0.0, 0])
            node_acc[0] += sum_ppm
            node_acc[1] += cnt
            node_totals[node_key][0] += sum_ppm
            node_totals[node_key][1] += cnt
            continue
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        quality = row.get("quality") if isinstance(row.get("quality"), dict) else {}
        if quality.get("ppm_calibrated") is not True:
            continue
        ppm = _finite_non_negative(payload.get("estimated_ppm"))
        if ppm is None:
            continue
        calibrated_node_keys_seen.add(node_key)
        bucket_key = _bucket_key_for_dt(row.get("effective_at"), granularity, zone)
        if bucket_key not in bucket_keys:
            continue
        node_acc = bucket_node_sums[bucket_key].setdefault(node_key, [0.0, 0])
        node_acc[0] += ppm
        node_acc[1] += 1
        node_totals[node_key][0] += ppm
        node_totals[node_key][1] += 1

    calibrated_node_keys = [
        (str(node.get("branch_id") or branch_id), node["source_id"])
        for node in lpg_nodes
        if (str(node.get("branch_id") or branch_id), node["source_id"]) in calibrated_node_keys_seen
    ]
    nodes_summary: list[dict[str, Any]] = []
    contributing_period_avgs: list[float] = []
    for node in lpg_nodes:
        n_key = (str(node.get("branch_id") or branch_id), node["source_id"])
        is_cal = n_key in calibrated_node_keys_seen
        total_sum, total_cnt = node_totals[n_key]
        node_avg = round(total_sum / total_cnt, 1) if (is_cal and total_cnt > 0) else None
        if node_avg is not None:
            contributing_period_avgs.append(node_avg)
        node_item: dict[str, Any] = {
            "source_id": node["source_id"],
            "label": lpg_labels[n_key],
            "calibrated": is_cal,
            "period_avg_ppm": node_avg,
            "sample_count": int(total_cnt),
        }
        if node.get("branch_id") is not None:
            node_item["branch_id"] = str(node["branch_id"])
        if node.get("branch_name") is not None:
            node_item["branch_name"] = node["branch_name"]
        nodes_summary.append(node_item)

    gas_bucket_series: list[dict[str, Any]] = []
    for entry in buckets:
        per_node = bucket_node_sums[entry["bucket"]]
        node_means = [acc[0] / acc[1] for acc in per_node.values() if acc[1] > 0]
        gas_bucket_series.append({
            "bucket": entry["bucket"],
            "label": entry["label"],
            "avg_ppm": round(sum(node_means) / len(node_means), 1) if node_means else None,
            "contributing_nodes": len(node_means),
        })

    gas_node_series: list[dict[str, Any]] = []
    for node in lpg_nodes:
        n_key = (str(node.get("branch_id") or branch_id), node["source_id"])
        if n_key not in calibrated_node_keys_seen:
            continue
        values: list[float | None] = []
        for entry in buckets:
            acc = bucket_node_sums[entry["bucket"]].get(n_key)
            values.append(round(acc[0] / acc[1], 1) if (acc and acc[1] > 0) else None)
        series_item: dict[str, Any] = {
            "source_id": node["source_id"],
            "label": lpg_labels[n_key],
            "calibrated": True,
            "values": values,
        }
        if node.get("branch_id") is not None:
            series_item["branch_id"] = str(node["branch_id"])
        if node.get("branch_name") is not None:
            series_item["branch_name"] = node["branch_name"]
        gas_node_series.append(series_item)

    if not calibrated_node_keys:
        gas_mode = "uncalibrated"
    elif len(calibrated_node_keys) == 1:
        gas_mode = "single_node"
    else:
        gas_mode = "multi_node_separate"

    overall_gas_avg = (
        round(sum(contributing_period_avgs) / len(contributing_period_avgs), 1)
        if contributing_period_avgs
        else None
    )

    seen_machine_incident_ids: set[str] = set()
    for row in incident_rows or []:
        if str(row.get("condition_key") or "").strip().lower() == "lpg_fuel":
            continue
        if str(row.get("domain") or "").strip().lower() != "machine":
            continue
        raw_id = row.get("id")
        inc_id = str(raw_id).strip() if raw_id is not None else ""
        if not inc_id or inc_id in seen_machine_incident_ids:
            continue
        opened_dt = _as_utc_dt(row.get("opened_at"))
        if opened_dt is None or _bucket_key_for_dt(opened_dt, granularity, zone) not in bucket_keys:
            continue
        seen_machine_incident_ids.add(inc_id)
        i_branch = str(row.get("branch_id") or branch_id)
        i_source = row.get("source_id")
        if isinstance(i_source, str) and (i_branch, i_source) in machine_stats:
            machine_stats[(i_branch, i_source)]["breakdown_count"] += 1

    programs_catalog = _resolve_program_labels(machines, observed_program_ids)
    machine_list: list[dict[str, Any]] = []
    for item in machine_stats.values():
        m_out: dict[str, Any] = {
            "source_id": item["source_id"],
            "label": item["label"],
            "device_type": item["device_type"],
            "completed_cycles": item["completed_cycles"],
            "running_seconds": item["running_seconds"],
            "running_minutes": round(item["running_seconds"] / 60.0, 1),
            "estimated_revenue_myr": str(item["estimated_revenue_myr"].quantize(Decimal("0.01"))),
            "breakdown_count": item["breakdown_count"],
            "cycles_by_program": dict(item["cycles_by_program"]),
        }
        if "branch_id" in item:
            m_out["branch_id"] = item["branch_id"]
        if "branch_name" in item:
            m_out["branch_name"] = item["branch_name"]
        machine_list.append(m_out)

    total_cycles = sum(m["completed_cycles"] for m in machine_list)
    total_running_seconds = sum(item["running_seconds"] for item in machine_stats.values())
    total_running_minutes = round(total_running_seconds / 60.0, 1)
    total_revenue = sum((item["estimated_revenue_myr"] for item in machine_stats.values()), Decimal("0.00"))

    program_labels = {item["program_id"]: item["label"] for item in programs_catalog}
    program_breakdown: list[dict[str, Any]] = []
    for pid, stats in program_totals.items():
        cnt = stats["completed_cycles"]
        rev = stats["estimated_revenue_myr"]
        program_breakdown.append({
            "program_id": pid,
            "label": program_labels.get(pid, _format_program_label(pid)),
            "completed_cycles": cnt,
            "estimated_revenue_myr": str(rev.quantize(Decimal("0.01"))),
            "avg_revenue_myr": str((rev / cnt).quantize(Decimal("0.01"))) if cnt > 0 else None,
            "share_pct": round(100.0 * cnt / total_cycles, 1) if total_cycles > 0 else None,
        })
    program_breakdown.sort(
        key=lambda item: (-item["completed_cycles"], -Decimal(item["estimated_revenue_myr"]), item["label"].lower())
    )

    outcomes_total = sum(outcomes_count.values())
    cycle_outcomes = {
        **outcomes_count,
        "total": outcomes_total,
        "completion_rate_pct": round(100.0 * outcomes_count["completed"] / outcomes_total, 1)
        if outcomes_total > 0
        else None,
    }

    hourly_demand = [
        {
            "hour": hour,
            "hour_label": f"{hour:02d}:00",
            "completed_cycles": hourly_buckets[hour]["completed_cycles"],
            "estimated_revenue_myr": str(hourly_buckets[hour]["estimated_revenue_myr"].quantize(Decimal("0.01"))),
        }
        for hour in range(24)
    ]

    branch_breakdown = _build_branch_breakdown(machine_stats, total_revenue, branches=branches)
    incident_metrics = _aggregate_incident_metrics(
        incident_rows or [],
        buckets=buckets,
        granularity=granularity,
        zone=zone,
    )
    branch_reliability = _build_branch_reliability_breakdown(
        incident_rows or [],
        branches=branches,
        machines=machines,
        lpg_nodes=lpg_nodes,
        buckets=buckets,
        granularity=granularity,
        zone=zone,
    )
    complaints_metrics = _aggregate_customer_complaints(
        customer_report_rows or [],
        buckets=buckets,
        granularity=granularity,
        zone=zone,
    )

    response: dict[str, Any] = {
        "branch_id": str(branch_id),
        "period": period,
        "granularity": granularity,
        "timezone": "Asia/Kuala_Lumpur",
        "coverage": "recorded_cloud_telemetry",
        "summary": {
            "completed_cycles": total_cycles,
            "running_seconds": total_running_seconds,
            "running_minutes": total_running_minutes,
            "estimated_revenue_myr": str(total_revenue.quantize(Decimal("0.01"))),
            "avg_gas_ppm": overall_gas_avg,
            "gas_node_count": len(calibrated_node_keys),
            "total_lpg_nodes": len(lpg_nodes),
            "gas_aggregation_mode": gas_mode,
            "complaints_total": complaints_metrics["total"],
            "incidents_total": incident_metrics["total_incidents"],
        },
        "programs": programs_catalog,
        "machines": machine_list,
        "branch_breakdown": branch_breakdown,
        "branch_reliability": branch_reliability,
        "program_breakdown": program_breakdown,
        "cycle_outcomes": cycle_outcomes,
        "hourly_demand": hourly_demand,
        "revenue_series": revenue_series,
        "gas_series": {
            "aggregation_mode": gas_mode,
            "node_count": len(calibrated_node_keys),
            "nodes": nodes_summary,
            "series": gas_bucket_series,
            "node_series": gas_node_series,
        },
        "incident_metrics": incident_metrics,
        "complaints": complaints_metrics,
    }
    if branch_count is not None:
        response["branch_count"] = branch_count
    return response


def _fetch_analytics_for_branches(
    conn: Any,
    org_id: UUID,
    branch_ids: list[UUID],
    period: AnalyticsPeriod,
    branch_id_label: str,
    branch_count: int | None = None,
    now_utc: datetime | None = None,
    branches: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Load and aggregate analytics across one or more authorized branches in one organization."""
    effective_now = now_utc or datetime.now(timezone.utc)
    if not branch_ids:
        return aggregate_branch_overview_analytics(
            branch_id=branch_id_label,
            period=period,
            machines=[],
            lpg_nodes=[],
            cycle_rows=[],
            daily_runtime_rows=[],
            telemetry_rows=[],
            now_utc=effective_now,
            branch_count=branch_count,
            branches=branches,
            incident_rows=[],
            customer_report_rows=[],
        )

    _granularity, start_utc, buckets, _zone = _analytics_time_buckets(period, now_utc=effective_now)
    first_local_date = buckets[0]["bucket"][:10]

    raw_machines = conn.execute(
        """select d.source_id, d.label, d.device_type, d.branch_id, b.name as branch_name,
                  d.status, m.state_payload
           from public.devices d
           join public.branches b on b.id = d.branch_id and b.organization_id = d.organization_id
           left join public.machine_latest m on m.device_id = d.id
           where d.branch_id = any(%s)
             and d.organization_id = %s
             and d.device_type in ('washer', 'dryer', 'washer_dryer')
           order by case when d.status='active' then 0 when d.status='maintenance' then 1 else 2 end,
                    d.updated_at desc, b.name, d.label, d.source_id, d.id""",
        (branch_ids, org_id),
    ).fetchall()

    raw_lpg_nodes = conn.execute(
        """select d.id, d.source_id, d.label, d.branch_id, b.name as branch_name, d.status,
                  coalesce((latest_obs.quality->>'ppm_calibrated')::boolean, false) as calibrated
           from public.devices d
           join public.branches b on b.id = d.branch_id and b.organization_id = d.organization_id
           left join public.lpg_latest latest_obs on latest_obs.device_id = d.id
           where d.branch_id = any(%s)
             and d.organization_id = %s
             and d.device_type = 'lpg_edge_node'
           order by case when d.status='active' then 0 when d.status='maintenance' then 1 else 2 end,
                    d.updated_at desc, b.name, d.label, d.source_id, d.id""",
        (branch_ids, org_id),
    ).fetchall()

    if period == "all":
        cycle_rows = conn.execute(
            """select c.cycle_id, c.gateway_id, c.branch_id, d.source_id, c.program_id, c.price_myr,
                      c.running_seconds, c.outcome, c.started_at, c.finished_at
               from public.machine_cycles c
               join public.devices d on d.id = c.device_id
               where c.branch_id = any(%s)
                 and c.organization_id = %s
               order by c.finished_at, c.cycle_id""",
            (branch_ids, org_id),
        ).fetchall()
    else:
        cycle_rows = conn.execute(
            """select c.cycle_id, c.gateway_id, c.branch_id, d.source_id, c.program_id, c.price_myr,
                      c.running_seconds, c.outcome, c.started_at, c.finished_at
               from public.machine_cycles c
               join public.devices d on d.id = c.device_id
               where c.branch_id = any(%s)
                 and c.organization_id = %s
                 and (
                     c.finished_at >= %s
                     or exists (
                         select 1
                         from public.machine_cycle_daily_runtime r
                         where r.gateway_id = c.gateway_id
                           and r.cycle_id = c.cycle_id
                           and r.local_date >= %s::date
                     )
                 )
               order by c.finished_at, c.cycle_id""",
            (branch_ids, org_id, start_utc, first_local_date),
        ).fetchall()

    cycle_ids = [row["cycle_id"] for row in cycle_rows]
    if cycle_ids:
        if period == "all":
            daily_runtime_rows = conn.execute(
                """select r.gateway_id, r.cycle_id, r.local_date, r.running_seconds
                   from public.machine_cycle_daily_runtime r
                   join public.machine_cycles c
                     on c.gateway_id = r.gateway_id
                    and c.cycle_id = r.cycle_id
                   where r.cycle_id = any(%s)
                     and c.organization_id = %s
                     and c.branch_id = any(%s)
                   order by r.local_date""",
                (cycle_ids, org_id, branch_ids),
            ).fetchall()
        else:
            daily_runtime_rows = conn.execute(
                """select r.gateway_id, r.cycle_id, r.local_date, r.running_seconds
                   from public.machine_cycle_daily_runtime r
                   join public.machine_cycles c
                     on c.gateway_id = r.gateway_id
                    and c.cycle_id = r.cycle_id
                   where r.cycle_id = any(%s)
                     and c.organization_id = %s
                     and c.branch_id = any(%s)
                     and r.local_date >= %s::date
                   order by r.local_date""",
                (cycle_ids, org_id, branch_ids, first_local_date),
            ).fetchall()
    else:
        daily_runtime_rows = []

    lpg_device_ids = [row["id"] for row in raw_lpg_nodes]
    if lpg_device_ids:
        trunc_unit = "hour" if period == "day" else "day"
        ppm_filter = """
            and o.quality->>'ppm_calibrated' = 'true'
            and o.payload ? 'estimated_ppm'
            and (o.payload->>'estimated_ppm') ~ '^[0-9]+(\\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        """
        if period == "all":
            telemetry_rows = conn.execute(
                f"""with pts as materialized (
                        select o.source_id, o.branch_id,
                               (date_trunc(%s, o.effective_at at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur') as effective_at,
                               (o.payload->>'estimated_ppm')::double precision as ppm
                        from public.telemetry_observations o
                        where o.organization_id = %s
                          and o.branch_id = any(%s)
                          and o.device_id = any(%s)
                          {ppm_filter}
                    )
                    select source_id, branch_id, effective_at,
                           count(*)::int as sample_count,
                           sum(ppm) as sum_ppm
                    from pts
                    group by 1, 2, 3
                    order by 3, 1""",
                (trunc_unit, org_id, branch_ids, lpg_device_ids),
            ).fetchall()
        else:
            telemetry_rows = conn.execute(
                f"""with pts as materialized (
                        select o.source_id, o.branch_id,
                               (date_trunc(%s, o.effective_at at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur') as effective_at,
                               (o.payload->>'estimated_ppm')::double precision as ppm
                        from public.telemetry_observations o
                        where o.organization_id = %s
                          and o.branch_id = any(%s)
                          and o.device_id = any(%s)
                          and o.effective_at >= %s
                          {ppm_filter}
                    )
                    select source_id, branch_id, effective_at,
                           count(*)::int as sample_count,
                           sum(ppm) as sum_ppm
                    from pts
                    group by 1, 2, 3
                    order by 3, 1""",
                (trunc_unit, org_id, branch_ids, lpg_device_ids, start_utc),
            ).fetchall()
    else:
        telemetry_rows = []

    if period == "all":
        incident_rows = conn.execute(
            """select id, branch_id, source_id, domain, severity, workflow_state,
                      opened_at, acknowledged_at, resolved_at
               from public.incidents
               where organization_id = %s
                 and branch_id = any(%s)
                 and condition_key <> 'lpg_fuel'
                 and opened_at <= %s
               order by opened_at, id""",
            (org_id, branch_ids, effective_now),
        ).fetchall()
    else:
        incident_rows = conn.execute(
            """select id, branch_id, source_id, domain, severity, workflow_state,
                      opened_at, acknowledged_at, resolved_at
               from public.incidents
               where organization_id = %s
                 and branch_id = any(%s)
                 and condition_key <> 'lpg_fuel'
                 and opened_at >= %s
                 and opened_at <= %s
               order by opened_at, id""",
            (org_id, branch_ids, start_utc, effective_now),
        ).fetchall()

    if period == "all":
        customer_report_rows = conn.execute(
            """select id, branch_id, category, status, created_at
               from public.customer_reports
               where organization_id = %s
                 and branch_id = any(%s)
                 and created_at <= %s
               order by created_at, id""",
            (org_id, branch_ids, effective_now),
        ).fetchall()
    else:
        customer_report_rows = conn.execute(
            """select id, branch_id, category, status, created_at
               from public.customer_reports
               where organization_id = %s
                 and branch_id = any(%s)
                 and created_at >= %s
                 and created_at <= %s
               order by created_at, id""",
            (org_id, branch_ids, start_utc, effective_now),
        ).fetchall()

    cycle_keys = {
        (str(row.get("branch_id") or branch_id_label), str(row.get("source_id") or ""))
        for row in cycle_rows
        if row.get("source_id")
    }
    machines: list[dict[str, Any]] = []
    seen_machine_keys: set[tuple[str, str]] = set()
    for m in raw_machines:
        key = (str(m.get("branch_id") or branch_id_label), str(m.get("source_id") or ""))
        if not key[1] or key in seen_machine_keys:
            continue
        m_status = str(m.get("status") or "active").strip().lower()
        if m_status == "retired" and key not in cycle_keys:
            continue
        seen_machine_keys.add(key)
        machines.append(dict(m))

    telemetry_keys = {
        (str(row.get("branch_id") or branch_id_label), str(row.get("source_id") or ""))
        for row in telemetry_rows
        if row.get("source_id")
    }
    lpg_nodes: list[dict[str, Any]] = []
    seen_lpg_keys: set[tuple[str, str]] = set()
    for n in raw_lpg_nodes:
        key = (str(n.get("branch_id") or branch_id_label), str(n.get("source_id") or ""))
        if not key[1] or key in seen_lpg_keys:
            continue
        n_status = str(n.get("status") or "active").strip().lower()
        if n_status == "retired" and key not in telemetry_keys:
            continue
        seen_lpg_keys.add(key)
        lpg_nodes.append(dict(n))

    return aggregate_branch_overview_analytics(
        branch_id=branch_id_label,
        period=period,
        machines=machines,
        lpg_nodes=lpg_nodes,
        cycle_rows=[dict(c) for c in cycle_rows],
        daily_runtime_rows=[dict(r) for r in daily_runtime_rows],
        telemetry_rows=[dict(t) for t in telemetry_rows],
        now_utc=effective_now,
        branch_count=branch_count,
        branches=branches,
        incident_rows=[dict(i) for i in incident_rows],
        customer_report_rows=[dict(r) for r in customer_report_rows],
    )


def _attach_health_and_narrative(
    analytics: dict[str, Any],
    *,
    organization_name: str,
    scope: str,
    scope_label: str,
    period: AnalyticsPeriod,
    use_llm: bool,
) -> dict[str, Any]:
    from branch_reports import (
        _extract_llm_facts,
        build_fallback_narrative,
        compute_health_score,
        synthesize_report_narrative,
    )

    health = compute_health_score(analytics)
    facts = _extract_llm_facts(
        organization_name=organization_name,
        scope=scope,
        scope_label=scope_label,
        period=period,
        analytics=analytics,
        health=health,
    )
    if use_llm:
        narrative = synthesize_report_narrative(facts)
    else:
        narrative = {
            "summary": build_fallback_narrative(facts),
            "source": "rule_based",
            "model": None,
            "fallback_reason": None,
        }
    return {
        **analytics,
        "health": health,
        "narrative": narrative,
    }


def _resolve_organization_name(conn: Any, member: dict[str, Any], org_id: Any) -> str:
    raw_name = member.get("organization_name")
    if isinstance(raw_name, str) and raw_name.strip():
        return raw_name.strip()
    org_row = conn.execute(
        "select name from public.organizations where id = %s",
        (org_id,),
    ).fetchone()
    if isinstance(org_row, dict):
        name = org_row.get("name")
        if isinstance(name, str) and name.strip():
            return name.strip()
    return "SpinSense Organization"


@router.get("/organization/analytics")
def get_organization_analytics(
    period: AnalyticsPeriod = "day",
    use_llm: bool = False,
    user=Depends(_user),
):
    now_utc = datetime.now(timezone.utc)
    with _database(read_only=True) as conn:
        member = _membership(conn, user["id"])
        if member["state"] != "active" or member["role"] != "owner":
            raise HTTPException(403, "Only active organization owners may view organization analytics")
        org_id = member["organization_id"]
        organization_name = _resolve_organization_name(conn, member, org_id)
        branch_rows = conn.execute(
            "select id, name from public.branches where organization_id = %s order by name, id",
            (org_id,),
        ).fetchall()
        branch_ids = [row["id"] for row in branch_rows]
        branches_meta = [dict(row) for row in branch_rows]
        analytics = _fetch_analytics_for_branches(
            conn=conn,
            org_id=org_id,
            branch_ids=branch_ids,
            period=period,
            branch_id_label="all",
            branch_count=len(branch_ids),
            now_utc=now_utc,
            branches=branches_meta,
        )
    return _attach_health_and_narrative(
        analytics,
        organization_name=organization_name,
        scope="all",
        scope_label="All Branches",
        period=period,
        use_llm=use_llm,
    )


@router.get("/branches/{branch_id}/overview/analytics")
def get_branch_overview_analytics(
    branch_id: UUID,
    period: AnalyticsPeriod = "day",
    use_llm: bool = False,
    user=Depends(_user),
):
    now_utc = datetime.now(timezone.utc)
    with _database(read_only=True) as conn:
        member, branch = _authorize_branch_access(
            conn,
            user["id"],
            branch_id,
            ("owner", "branch_manager", "machine_maintenance"),
        )
        org_id = member["organization_id"]
        organization_name = (
            _resolve_organization_name(conn, member, org_id)
            if member["role"] in ("owner", "branch_manager")
            else "SpinSense Organization"
        )
        analytics = _fetch_analytics_for_branches(
            conn=conn,
            org_id=org_id,
            branch_ids=[branch_id],
            period=period,
            branch_id_label=str(branch_id),
            now_utc=now_utc,
            branches=[{"id": branch["id"], "name": branch["name"]}],
        )
    if member["role"] == "machine_maintenance":
        return {
            **analytics,
            "summary": {
                **analytics["summary"],
                "estimated_revenue_myr": "0.00",
            },
            "machines": [
                {**m, "estimated_revenue_myr": "0.00"}
                for m in analytics.get("machines", [])
            ],
            "programs": [
                {**p, "estimated_revenue_myr": "0.00"}
                for p in analytics.get("programs", [])
            ],
            "revenue_series": [],
        }
    return _attach_health_and_narrative(
        analytics,
        organization_name=organization_name,
        scope=str(branch_id),
        scope_label=str(branch["name"]),
        period=period,
        use_llm=use_llm,
    )
