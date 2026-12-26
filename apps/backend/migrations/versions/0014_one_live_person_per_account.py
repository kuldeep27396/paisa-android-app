"""Keep one live record per person in each account's list

Revision ID: 0014
Revises: 0013

Two overlapping pulls could each insert the same friend; a partial unique index makes
the second insert fail instead of splitting balances across two copies. Any such
duplicate that already exists is tombstoned, keeping the live one ("me" first, then
the earliest). Deleted copies stay: a deleted row and its later re-add share canon
legitimately.
"""
from alembic import op
import sqlalchemy as sa


revision = '0014'
down_revision = '0013'
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    bind.execute(sa.text("""
        UPDATE people SET deleted = :yes WHERE id IN (
            SELECT id FROM (
                SELECT id, ROW_NUMBER() OVER (
                    PARTITION BY owner_id, canon ORDER BY is_me DESC, seq ASC, id ASC
                ) AS rn FROM people WHERE deleted = :no
            ) AS ranked WHERE rn > 1
        )
    """), {"yes": True, "no": False})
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
