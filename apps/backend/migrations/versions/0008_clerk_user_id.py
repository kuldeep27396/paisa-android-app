"""Clerk user id on accounts that sign in through Clerk

Revision ID: 0008
Revises: 0007
"""
from alembic import op
import sqlalchemy as sa


revision = '0008'
down_revision = '0007'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('users') as batch:
        batch.add_column(sa.Column('clerk_id', sa.String(length=64), nullable=True))
        batch.create_unique_constraint('uq_users_clerk_id', ['clerk_id'])


def downgrade() -> None:
    with op.batch_alter_table('users') as batch:
        batch.drop_constraint('uq_users_clerk_id', type_='unique')
        batch.drop_column('clerk_id')
