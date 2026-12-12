"""Apply migration 025_report_email_schedules.sql to the configured Supabase PostgreSQL DB."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "025_report_email_schedules.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=15) as conn:
        try:
            conn.execute(sql)
            check = conn.execute(
                """select
                       to_regclass('public.report_email_schedules') is not null,
                       (select relrowsecurity from pg_class
                        where relnamespace = 'public'::regnamespace and relname = 'report_email_schedules'),
                       has_table_privilege('anon', 'public.report_email_schedules', 'SELECT'),
                       has_table_privilege('authenticated', 'public.report_email_schedules', 'SELECT')"""
            ).fetchone()
            if not check or not check[0] or not check[1] or check[2] or check[3]:
                raise RuntimeError(f"Migration 025 verification failed: {check}")
            conn.commit()
            print(f"Migration 025 applied and verified: {check}")
        except BaseException:
            conn.rollback()
            raise


if __name__ == "__main__":
    main()
