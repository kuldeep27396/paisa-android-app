"""Add private owner-scoped card_bill_reviews table (opt-in summary sync)

Revision ID: 0012
Revises: 0011
"""
from alembic import op
import sqlalchemy as sa


revision = '0012'
down_revision = '0011'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'card_bill_reviews',
        sa.Column('id', sa.String(length=64), nullable=False),
        sa.Column('owner_id', sa.String(length=36), nullable=False),
        sa.Column('card_id', sa.String(length=80), nullable=False),
        sa.Column('period', sa.String(length=7), nullable=False),
        sa.Column('currency', sa.String(length=3), nullable=False),
        sa.Column('total_due_minor', sa.BigInteger(), nullable=True),
        sa.Column('minimum_due_minor', sa.BigInteger(), nullable=True),
        sa.Column('due_date', sa.String(length=10), nullable=True),
        sa.Column('fees_minor', sa.BigInteger(), nullable=True),
        sa.Column('interest_minor', sa.BigInteger(), nullable=True),
        sa.Column('reviewed_at', sa.String(length=40), nullable=False),
        sa.Column('updated_at', sa.String(length=40), nullable=False),
        sa.Column('deleted', sa.Boolean(), nullable=False),
        sa.Column('revision', sa.Integer(), nullable=False, server_default='1'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_card_bill_reviews_owner_id', 'card_bill_reviews', ['owner_id'])
    op.create_index('ix_card_bill_reviews_owner_period', 'card_bill_reviews', ['owner_id', 'period'])


def downgrade() -> None:
    op.drop_index('ix_card_bill_reviews_owner_period', table_name='card_bill_reviews')
    op.drop_index('ix_card_bill_reviews_owner_id', table_name='card_bill_reviews')
    op.drop_table('card_bill_reviews')
