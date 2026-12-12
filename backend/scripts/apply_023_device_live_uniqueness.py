"""Apply migration 023_device_active_maintenance_uniqueness.sql to the configured Supabase PostgreSQL DB."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "023_device_active_maintenance_uniqueness.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=15) as conn:
        try:
            duplicates = conn.execute(
                """select branch_id, source_id, count(*)
                   from public.devices
                   where status in ('active', 'maintenance')
                   group by branch_id, source_id
                   having count(*) > 1"""
            ).fetchall()
            if duplicates:
                raise RuntimeError(f"Duplicate live devices exist before migration 023: {duplicates}")

            conn.execute(sql)
            check = conn.execute(
                """select
                       to_regclass('public.unique_live_device_per_branch') is not null,
                       to_regclass('public.unique_active_device_per_branch') is null,
                       (select relrowsecurity from pg_class
                        where relnamespace = 'public'::regnamespace and relname = 'devices'),
                       has_table_privilege('anon', 'public.devices', 'SELECT'),
                       has_table_privilege('authenticated', 'public.devices', 'SELECT')"""
            ).fetchone()
            if not check or not check[0] or not check[1] or not check[2] or check[3] or check[4]:
                raise RuntimeError(f"Migration 023 verification failed: {check}")
            conn.commit()
            print(f"Migration 023 applied and verified: {check}")
        except BaseException:
            conn.rollback()
            raise


if __name__ == "__main__":
    main()
