"""Apply migration 027_lpg_zero_empty_scale.sql to the configured Supabase PostgreSQL DB."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "027_lpg_zero_empty_scale.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=15) as conn:
        try:
            conn.execute(sql)
            check = conn.execute(
                """select
                       pg_get_constraintdef(oid),
                       (select relrowsecurity from pg_class
                        where relnamespace = 'public'::regnamespace and relname = 'lpg_commands'),
                       has_table_privilege('anon', 'public.lpg_commands', 'SELECT'),
                       has_table_privilege('authenticated', 'public.lpg_commands', 'SELECT')
                   from pg_constraint
                   where conrelid = 'public.lpg_commands'::regclass
                     and conname = 'lpg_commands_action_check'"""
            ).fetchone()
            if (
                not check
                or "zero_empty_scale" not in str(check[0])
                or not check[1]
                or check[2]
                or check[3]
            ):
                raise RuntimeError(f"Migration 027 verification failed: {check}")
            conn.commit()
            print(f"Migration 027 applied and verified: {check}")
        except BaseException:
            conn.rollback()
            raise


if __name__ == "__main__":
    main()
