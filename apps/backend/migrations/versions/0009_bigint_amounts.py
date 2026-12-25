"""Widen expense and settlement amount_minor columns to BIGINT

Revision ID: 0009
Revises: 0008
"""
from alembic import op
import sqlalchemy as sa


revision = '0009'
down_revision = '0008'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('expenses') as batch:
        batch.alter_column('amount_minor', existing_type=sa.Integer(), type_=sa.BigInteger(), nullable=False)
    with op.batch_alter_table('settlements') as batch:
        batch.alter_column('amount_minor', existing_type=sa.Integer(), type_=sa.BigInteger(), nullable=False)


def downgrade() -> None:
    with op.batch_alter_table('expenses') as batch:
        batch.alter_column('amount_minor', existing_type=sa.BigInteger(), type_=sa.Integer(), nullable=False)
    with op.batch_alter_table('settlements') as batch:
        batch.alter_column('amount_minor', existing_type=sa.BigInteger(), type_=sa.Integer(), nullable=False)
