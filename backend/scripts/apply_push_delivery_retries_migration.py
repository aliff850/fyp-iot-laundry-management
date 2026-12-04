"""Apply additive migration 019_push_delivery_retries_and_email_fallback.sql to Supabase PostgreSQL."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "019_push_delivery_retries_and_email_fallback.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=10) as conn:
        for table in ("public.push_delivery_attempts", "public.push_subscriptions", "public.profiles"):
            exists = conn.execute("select to_regclass(%s) is not null", (table,)).fetchone()
            if not exists or not exists[0]:
                raise RuntimeError(f"{table} is absent; no migration applied")

        try:
            conn.execute(sql)

            status_check = conn.execute(
                """select pg_get_constraintdef(oid)
                   from pg_constraint
                   where conrelid = 'public.push_delivery_attempts'::regclass
                     and conname = 'push_delivery_attempts_status_check'"""
            ).fetchone()
            if not status_check or "'pending'" not in status_check[0]:
                raise RuntimeError("push_delivery_attempts_status_check verification failed")

            attempt_cols = {
                row[0]
                for row in conn.execute(
                    """select column_name
                       from information_schema.columns
                       where table_schema = 'public'
                         and table_name = 'push_delivery_attempts'"""
                ).fetchall()
            }
            for col in ("payload_json", "retry_count", "next_retry_at", "last_attempt_at"):
                if col not in attempt_cols:
                    raise RuntimeError(f"push_delivery_attempts.{col} missing after migration")

            pref_col = conn.execute(
                """select 1
                   from information_schema.columns
                   where table_schema = 'public'
                     and table_name = 'profiles'
                     and column_name = 'push_email_fallback'"""
            ).fetchone()
            if not pref_col:
                raise RuntimeError("profiles.push_email_fallback missing after migration")

            rls_row = conn.execute(
                """select relrowsecurity
                   from pg_class
                   where oid = 'public.email_alert_attempts'::regclass"""
            ).fetchone()
            if not rls_row or not rls_row[0]:
                raise RuntimeError("public.email_alert_attempts RLS verification failed")

            grant_row = conn.execute(
                """select has_table_privilege('anon', 'public.email_alert_attempts', 'SELECT'),
                          has_table_privilege('authenticated', 'public.email_alert_attempts', 'SELECT'),
                          has_table_privilege('anon', 'public.email_alert_attempts', 'INSERT'),
                          has_table_privilege('authenticated', 'public.email_alert_attempts', 'INSERT')"""
            ).fetchone()
            if grant_row and any(grant_row):
                raise RuntimeError("public.email_alert_attempts privilege revocation failed")

            conn.commit()
        except BaseException:
            conn.rollback()
            raise

    print(
        "Migration 019 committed: push_delivery_attempts retries, "
        "profiles.push_email_fallback, and RLS-protected email_alert_attempts verified"
    )


if __name__ == "__main__":
    main()
