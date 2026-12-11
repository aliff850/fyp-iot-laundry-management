"""Apply migration 026_branch_lpg_alert_settings.sql to the configured Supabase PostgreSQL DB."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "026_branch_lpg_alert_settings.sql"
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
                             and table_name = 'branches'
                             and column_name = 'lpg_alert_settings'
                       ),
                       not exists (
                           select 1
                           from information_schema.columns
                           where table_schema = 'public'
                             and table_name = 'lpg_node_config'
                             and column_name in ('low_lpg_warn_kg', 'low_lpg_crit_kg', 'alert_settings_updated_at')
                       ),
                       (select relrowsecurity from pg_class
                        where relnamespace = 'public'::regnamespace and relname = 'branches'),
                       has_table_privilege('anon', 'public.branches', 'SELECT'),
                       has_table_privilege('authenticated', 'public.branches', 'SELECT')"""
            ).fetchone()
            if not check or not check[0] or not check[1] or not check[2] or check[3] or check[4]:
                raise RuntimeError(f"Migration 026 verification failed: {check}")
            conn.commit()
            print(f"Migration 026 applied and verified: {check}")
        except BaseException:
            conn.rollback()
            raise


if __name__ == "__main__":
    main()
