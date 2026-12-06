"""Apply migration 022_user_notification_read_states.sql to the configured Supabase PostgreSQL DB."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "022_user_notification_read_states.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=15) as conn:
        try:
            conn.execute(sql)
            check = conn.execute(
                """select
                       to_regclass('public.user_notification_states') is not null,
                       (select relrowsecurity from pg_class
                        where relnamespace = 'public'::regnamespace and relname = 'user_notification_states'),
                       has_table_privilege('anon', 'public.user_notification_states', 'SELECT'),
                       has_table_privilege('authenticated', 'public.user_notification_states', 'SELECT')"""
            ).fetchone()
            if not check or not check[0] or not check[1] or check[2] or check[3]:
                raise RuntimeError(f"Migration 022 verification failed: {check}")
            conn.commit()
            print(f"Migration 022 applied and verified: {check}")
        except BaseException:
            conn.rollback()
            raise


if __name__ == "__main__":
    main()
