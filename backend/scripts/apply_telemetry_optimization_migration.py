"""Apply migration 020_optimize_telemetry_observations.sql and VACUUM FULL telemetry_observations."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "020_optimize_telemetry_observations.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=15) as conn:
        exists = conn.execute(
            "select to_regclass('public.telemetry_observations') is not null"
        ).fetchone()
        if not exists or not exists[0]:
            raise RuntimeError("public.telemetry_observations is absent; no migration applied")

        before = conn.execute(
            """select count(*), pg_size_pretty(pg_total_relation_size('public.telemetry_observations'))
               from public.telemetry_observations"""
        ).fetchone()
        print(f"Before migration 020: rows={before[0]} total_size={before[1]}")

        try:
            conn.execute(sql)
            check = conn.execute(
                """select
                       (select count(*) from public.telemetry_observations),
                       (select count(*) from public.telemetry_observations o
                        join public.devices d on d.id = o.device_id
                        where d.device_type in ('washer', 'dryer', 'washer_dryer')),
                       (select count(*) from public.telemetry_observations where effective_at is null),
                       to_regclass('public.idx_telemetry_obs_org_branch_dev_eff') is not null,
                       to_regclass('public.idx_telemetry_obs_gas_calibrated') is not null,
                       to_regclass('public.idx_telemetry_obs_effective_at') is not null,
                       to_regprocedure('public.prune_old_lpg_telemetry(integer)') is not null,
                       (select relrowsecurity from pg_class
                        where relnamespace = 'public'::regnamespace and relname = 'telemetry_observations')"""
            ).fetchone()
            if (
                not check
                or check[1] != 0
                or check[2] != 0
                or not check[3]
                or not check[4]
                or not check[5]
                or not check[6]
                or not check[7]
            ):
                raise RuntimeError(f"Migration 020 verification failed: {check}")
            conn.commit()
        except BaseException:
            conn.rollback()
            raise

    with psycopg.connect(dsn, connect_timeout=30, autocommit=True) as vacuum_conn:
        vacuum_conn.execute("vacuum (full, analyze) public.telemetry_observations")
        after = vacuum_conn.execute(
            """select
                   count(*),
                   pg_size_pretty(pg_relation_size('public.telemetry_observations')),
                   pg_size_pretty(pg_indexes_size('public.telemetry_observations')),
                   pg_size_pretty(pg_total_relation_size('public.telemetry_observations'))
               from public.telemetry_observations"""
        ).fetchone()
        print(
            f"Migration 020 committed & compacted: rows={after[0]} "
            f"heap={after[1]} indexes={after[2]} total={after[3]}"
        )


if __name__ == "__main__":
    main()
