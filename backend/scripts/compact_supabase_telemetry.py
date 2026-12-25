"""Safely compact redundant normal-gas LPG telemetry rows in Supabase PostgreSQL.

Always preserves:
- Every row with gas_condition in ('warning', 'critical', 'out_of_range')
- Every row with maintenance_session_kind = 'tank_swap'
- The earliest row of every (device_id, floor(epoch(effective_at) / bucket_seconds)) bucket

Dry-run by default; pass --apply to delete redundant rows and run VACUUM (FULL, ANALYZE).
"""

from __future__ import annotations

import argparse
from pathlib import Path
import sys

import psycopg
from psycopg.rows import dict_row

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration  # noqa: E402


def _scope_clause(scope: str) -> str:
    if scope == "dec20":
        return (
            "where cloud_received_at >= '2026-12-20'::timestamptz "
            "and cloud_received_at < '2026-12-21'::timestamptz"
        )
    return ""


def _preview_counts(conn: psycopg.Connection, *, scope: str, bucket_seconds: int) -> dict:
    where_sql = _scope_clause(scope)
    return conn.execute(
        f"""with ranked as (
                select
                    id,
                    coalesce(quality->>'gas_condition', 'normal') as gas_cond,
                    coalesce(quality->>'maintenance_session_kind', '') as maint_kind,
                    row_number() over (
                        partition by device_id, floor(extract(epoch from effective_at) / %s)
                        order by effective_at asc, id asc
                    ) as bucket_rn
                from public.telemetry_observations
                {where_sql}
            )
            select
                count(*) as total,
                count(*) filter (where gas_cond in ('warning', 'critical', 'out_of_range')) as gas_alerts_kept,
                count(*) filter (where maint_kind = 'tank_swap') as tank_swaps_kept,
                count(*) filter (
                    where gas_cond not in ('warning', 'critical', 'out_of_range')
                      and maint_kind <> 'tank_swap'
                      and bucket_rn = 1
                ) as checkpoints_kept,
                count(*) filter (
                    where gas_cond not in ('warning', 'critical', 'out_of_range')
                      and maint_kind <> 'tank_swap'
                      and bucket_rn > 1
                ) as jitter_deletable
            from ranked""",
        (bucket_seconds,),
    ).fetchone()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scope", choices=("all", "dec20"), default="all")
    parser.add_argument("--bucket-seconds", type=int, default=900)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    bucket_seconds = max(60, int(args.bucket_seconds))
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=15, row_factory=dict_row) as conn:
        before_sz = conn.execute(
            """select count(*) as total_rows,
                      pg_size_pretty(pg_relation_size('public.telemetry_observations')) as heap,
                      pg_size_pretty(pg_indexes_size('public.telemetry_observations')) as indexes,
                      pg_size_pretty(pg_total_relation_size('public.telemetry_observations')) as total_size
               from public.telemetry_observations"""
        ).fetchone()
        before_alerts = conn.execute(
            """select
                   count(*) filter (where coalesce(quality->>'gas_condition', 'normal') in ('warning', 'critical', 'out_of_range')) as gas_alerts,
                   count(*) filter (where coalesce(quality->>'maintenance_session_kind', '') = 'tank_swap') as tank_swaps
               from public.telemetry_observations"""
        ).fetchone()
        plan = _preview_counts(conn, scope=args.scope, bucket_seconds=bucket_seconds)
        print(f"Before: {dict(before_sz)} alerts_swaps={dict(before_alerts)}")
        print(f"Plan (scope={args.scope}, bucket={bucket_seconds}s): {dict(plan)}")

        if not args.apply:
            print("Dry-run only. Re-run with --apply to execute deletion and VACUUM (FULL, ANALYZE).")
            return

        where_sql = _scope_clause(args.scope)
        deleted = conn.execute(
            f"""with ranked as (
                    select
                        id,
                        coalesce(quality->>'gas_condition', 'normal') as gas_cond,
                        coalesce(quality->>'maintenance_session_kind', '') as maint_kind,
                        row_number() over (
                            partition by device_id, floor(extract(epoch from effective_at) / %s)
                            order by effective_at asc, id asc
                        ) as bucket_rn
                    from public.telemetry_observations
                    {where_sql}
                )
                delete from public.telemetry_observations o
                using ranked r
                where o.id = r.id
                  and r.gas_cond not in ('warning', 'critical', 'out_of_range')
                  and r.maint_kind <> 'tank_swap'
                  and r.bucket_rn > 1""",
            (bucket_seconds,),
        ).rowcount
        after_alerts = conn.execute(
            """select
                   count(*) filter (where coalesce(quality->>'gas_condition', 'normal') in ('warning', 'critical', 'out_of_range')) as gas_alerts,
                   count(*) filter (where coalesce(quality->>'maintenance_session_kind', '') = 'tank_swap') as tank_swaps
               from public.telemetry_observations"""
        ).fetchone()
        if after_alerts != before_alerts:
            conn.rollback()
            raise RuntimeError(f"Safety check failed: before={before_alerts} after={after_alerts}")
        conn.commit()
        print(f"Deleted rows: {deleted} (alerts/tank_swaps preserved exactly: {dict(after_alerts)})")

    with psycopg.connect(dsn, connect_timeout=30, autocommit=True, row_factory=dict_row) as vacuum_conn:
        vacuum_conn.execute("vacuum (full, analyze) public.telemetry_observations")
        after_sz = vacuum_conn.execute(
            """select count(*) as total_rows,
                      pg_size_pretty(pg_relation_size('public.telemetry_observations')) as heap,
                      pg_size_pretty(pg_indexes_size('public.telemetry_observations')) as indexes,
                      pg_size_pretty(pg_total_relation_size('public.telemetry_observations')) as total_size
               from public.telemetry_observations"""
        ).fetchone()
        print(f"After VACUUM (FULL, ANALYZE): {dict(after_sz)}")


if __name__ == "__main__":
    main()
