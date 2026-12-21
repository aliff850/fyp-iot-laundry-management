"""Apply additive migration 029_join_request_reapply.sql."""

from pathlib import Path
import sys

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from onboarding import _configuration


def main() -> None:
    migration = (
        Path(__file__).resolve().parents[1]
        / "migrations"
        / "029_join_request_reapply.sql"
    )
    sql = migration.read_text(encoding="utf-8").replace("begin;", "", 1).rsplit("commit;", 1)[0]
    _, _, dsn = _configuration()

    with psycopg.connect(dsn, connect_timeout=10) as conn:
        before_counts = conn.execute(
            """select
                (select count(*) from public.memberships),
                (select count(*) from public.join_requests),
                (select count(*) from public.join_request_decisions)"""
        ).fetchone()

        conn.execute(sql)

        old_unique = conn.execute(
            """select c.conname
               from pg_constraint c
               join pg_attribute a
                 on a.attrelid = c.conrelid
                and a.attnum = any(c.conkey)
               where c.conrelid = 'public.join_requests'::regclass
                 and c.contype = 'u'
                 and array_length(c.conkey, 1) = 1
                 and a.attname = 'user_id'"""
        ).fetchall()
        if old_unique:
            raise RuntimeError(f"Old UNIQUE(user_id) constraint still present: {old_unique}")

        idx_row = conn.execute(
            """select indexname
               from pg_indexes
               where schemaname = 'public'
                 and tablename = 'join_requests'
                 and indexname = 'join_requests_one_open_per_user_idx'"""
        ).fetchone()
        if not idx_row:
            raise RuntimeError("Partial unique index join_requests_one_open_per_user_idx missing")

        after_counts = conn.execute(
            """select
                (select count(*) from public.memberships),
                (select count(*) from public.join_requests),
                (select count(*) from public.join_request_decisions)"""
        ).fetchone()
        if before_counts != after_counts:
            raise RuntimeError(f"Unexpected row count change: before={before_counts}, after={after_counts}")

        conn.commit()
    print(f"Applied 029_join_request_reapply.sql (row counts unchanged: {after_counts}).")


if __name__ == "__main__":
    main()
