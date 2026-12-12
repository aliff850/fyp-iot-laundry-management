"""Apply additive migration 021_public_demo_checkouts.sql to Supabase PostgreSQL."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "021_public_demo_checkouts.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=10) as conn:
        for table in ("public.machine_commands", "public.devices"):
            exists = conn.execute("select to_regclass(%s) is not null", (table,)).fetchone()
            if not exists or not exists[0]:
                raise RuntimeError(f"{table} is absent; no migration applied")

        try:
            conn.execute(sql)

            nullable_row = conn.execute(
                """select is_nullable
                   from information_schema.columns
                   where table_schema = 'public'
                     and table_name = 'machine_commands'
                     and column_name = 'actor_user_id'"""
            ).fetchone()
            if not nullable_row or nullable_row[0] != "YES":
                raise RuntimeError("machine_commands.actor_user_id nullable migration failed")

            demo_exists = conn.execute(
                "select to_regclass('public.demo_checkouts') is not null"
            ).fetchone()
            if not demo_exists or not demo_exists[0]:
                raise RuntimeError("public.demo_checkouts table missing after migration")

            rls_row = conn.execute(
                """select relrowsecurity
                   from pg_class
                   where oid = 'public.demo_checkouts'::regclass"""
            ).fetchone()
            if not rls_row or not rls_row[0]:
                raise RuntimeError("public.demo_checkouts RLS verification failed")

            grant_row = conn.execute(
                """select has_table_privilege('anon', 'public.demo_checkouts', 'SELECT'),
                          has_table_privilege('authenticated', 'public.demo_checkouts', 'SELECT'),
                          has_table_privilege('anon', 'public.demo_checkouts', 'INSERT'),
                          has_table_privilege('authenticated', 'public.demo_checkouts', 'INSERT')"""
            ).fetchone()
            if grant_row and any(grant_row):
                raise RuntimeError("public.demo_checkouts privilege revocation failed")

            conn.commit()
            print("Migration 021 applied and verified cleanly.")
        except BaseException:
            conn.rollback()
            raise


if __name__ == "__main__":
    main()
