"""Apply additive migration 028_lpg_buzzer_settings.sql."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "028_lpg_buzzer_settings.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=10) as conn:
        before = conn.execute(
            """select
                to_regclass('public.lpg_node_config') is not null,
                to_regclass('public.lpg_commands') is not null"""
        ).fetchone()
        if not before or not all(before):
            raise RuntimeError("Required prerequisite tables are absent; no migration applied")

        conn.execute(sql)

        check_row = conn.execute(
            """select pg_get_constraintdef(oid)
               from pg_constraint
               where conrelid = 'public.lpg_commands'::regclass
                 and conname = 'lpg_commands_action_check'"""
        ).fetchone()
        if (
            not check_row
            or "update_buzzer_settings" not in check_row[0]
            or "test_buzzer" not in check_row[0]
        ):
            raise RuntimeError("lpg_commands_action_check verification failed")

        cols = conn.execute(
            """select column_name
               from information_schema.columns
               where table_schema = 'public'
                 and table_name = 'lpg_node_config'
                 and column_name in (
                     'buzzer_enabled', 'buzzer_match_branch',
                     'buzzer_warn_ppm', 'buzzer_crit_ppm',
                     'buzzer_warn_v', 'buzzer_alarm_v'
                 )"""
        ).fetchall()
        if len(cols) != 6:
            raise RuntimeError(f"lpg_node_config new columns verification failed (found {len(cols)}/6)")

        conn.commit()
    print("Applied 028_lpg_buzzer_settings.sql and verified constraints/columns.")


if __name__ == "__main__":
    main()
