"""Keep one live record per person in each account's list

Revision ID: 0014
Revises: 0013

Two overlapping pulls could each insert the same friend; a partial unique index makes
the second insert fail instead of splitting balances across two copies. Any such
duplicate that already exists is tombstoned, keeping the live one ("me" first, then
the earliest). Each tombstone gets a new sync number so a phone that already stored
both copies sees the deletion on its next pull. Deleted copies stay: a deleted row
and its later re-add share canon legitimately.
"""
from datetime import datetime, timezone

from alembic import op
import sqlalchemy as sa


revision = '0014'
down_revision = '0013'
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    dupes = bind.execute(sa.text("""
        SELECT id FROM (
            SELECT id, ROW_NUMBER() OVER (
                PARTITION BY owner_id, canon ORDER BY is_me DESC, seq ASC, id ASC
            ) AS rn FROM people WHERE deleted = :no
        ) AS ranked WHERE rn > 1
        ORDER BY id
    """), {"no": False}).fetchall()
    if dupes:
        # Newer than every existing change, so a phone whose cursor is the old max still receives the deletion.
        floor = bind.execute(sa.text("SELECT COALESCE(MAX(value), 0) FROM counters WHERE name = 'sync'")).scalar() or 0
        highest = bind.execute(sa.text("SELECT COALESCE(MAX(seq), 0) FROM people")).scalar() or 0
        stamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        next_seq = max(int(floor), int(highest))
        for (person_id,) in dupes:
            next_seq += 1
            bind.execute(sa.text("""
                UPDATE people
                SET deleted = :yes, seq = :seq, revision = revision + 1, updated_at = :updated
                WHERE id = :id
            """), {"yes": True, "seq": next_seq, "updated": stamp, "id": person_id})
        bind.execute(sa.text("UPDATE counters SET value = :value WHERE name = 'sync'"), {"value": next_seq})
    op.create_index(
        "uq_people_live_canon",
        "people",
        ["owner_id", "canon"],
        unique=True,
        sqlite_where=sa.text("deleted = 0"),
        postgresql_where=sa.text("deleted = false"),
    )


def downgrade() -> None:
    op.drop_index("uq_people_live_canon", table_name="people")
