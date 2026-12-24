"""a request limit in front of the AI readers

Revision ID: 0003
Revises: 0002
"""
from alembic import op
import sqlalchemy as sa


revision = '0003'
down_revision = '0002'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('ai_reads',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('user_id', sa.String(length=36), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_ai_reads_user_id'), 'ai_reads', ['user_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_ai_reads_user_id'), table_name='ai_reads')
    op.drop_table('ai_reads')