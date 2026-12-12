"""Apply migration 024_push_alert_preferences.sql to the configured Supabase PostgreSQL DB."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "024_push_alert_preferences.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=15) as conn:
        try:
            conn.execute(sql)
            check = conn.execute(
                """select
                       exists (
                           select 1
                           from information_schema.columns
                           where table_schema = 'public'
                             and table_name = 'profiles'
                             and column_name = 'push_alert_preferences'
                             and data_type = 'jsonb'
                       ),
                       (select relrowsecurity from pg_class
                        where relnamespace = 'public'::regnamespace and relname = 'profiles'),
                       has_table_privilege('anon', 'public.profiles', 'SELECT'),
                       has_table_privilege('authenticated', 'public.profiles', 'SELECT')"""
            ).fetchone()
            if not check or not check[0] or not check[1] or check[2] or check[3]:
                raise RuntimeError(f"Migration 024 verification failed: {check}")
            conn.commit()
            print(f"Migration 024 applied and verified: {check}")
        except BaseException:
            conn.rollback()
            raise


if __name__ == "__main__":
    main()
