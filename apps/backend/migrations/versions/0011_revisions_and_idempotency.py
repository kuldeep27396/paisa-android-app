"""Add request_hash to idempotent_answers and revision to synced records

Revision ID: 0011
Revises: 0010
"""
from alembic import op
import sqlalchemy as sa


revision = '0011'
down_revision = '0010'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('idempotent_answers') as batch:
        batch.add_column(sa.Column('request_hash', sa.String(length=64), nullable=True))
    for table in ('people', 'groups', 'expenses', 'settlements'):
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column('revision', sa.Integer(), nullable=False, server_default='1'))


def downgrade() -> None:
    for table in ('settlements', 'expenses', 'groups', 'people'):
        with op.batch_alter_table(table) as batch:
            batch.drop_column('revision')
    with op.batch_alter_table('idempotent_answers') as batch:
        batch.drop_column('request_hash')
