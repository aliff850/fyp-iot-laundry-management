"""Apply migration 027_lpg_scale_fault_notification_state.sql to the configured Supabase PostgreSQL DB."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "027_lpg_scale_fault_notification_state.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=15) as conn:
        try:
            conn.execute(sql)
            check = conn.execute(
                """select
                       exists (
                           select 1 from information_schema.columns
                           where table_schema = 'public'
                             and table_name = 'device_notification_states'
                             and column_name = 'last_scale_fault'
                       ),
                       (select relrowsecurity from pg_class
                        where relnamespace = 'public'::regnamespace and relname = 'device_notification_states'),
                       has_table_privilege('anon', 'public.device_notification_states', 'SELECT'),
                       has_table_privilege('authenticated', 'public.device_notification_states', 'SELECT'),
                       (select count(*)::int from public.incidents
                        where condition_key = 'lpg_scale_fault'
                          and (workflow_state <> 'resolved' or edge_condition_state <> 'cleared'))"""
            ).fetchone()
            if not check or not check[0] or not check[1] or check[2] or check[3] or check[4] != 0:
                raise RuntimeError(f"Migration 027 verification failed: {check}")
            conn.commit()
            print(f"Migration 027 applied and verified: {check}")
        except BaseException:
            conn.rollback()
            raise


if __name__ == "__main__":
    main()
