"""Add managed encrypted backup metadata and retryable cleanup tables

Revision ID: 0010
Revises: 0009
"""
from alembic import op
import sqlalchemy as sa


revision = '0010'
down_revision = '0009'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'backup_snapshots',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('owner_id', sa.String(length=36), nullable=False),
        sa.Column('object_path', sa.String(length=180), nullable=False),
        sa.Column('format_version', sa.Integer(), nullable=False),
        sa.Column('size_bytes', sa.Integer(), nullable=False),
        sa.Column('sha256', sa.String(length=64), nullable=False),
        sa.Column('state', sa.String(length=16), nullable=False),
        sa.Column('idempotency_key', sa.String(length=80), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('object_path'),
        sa.UniqueConstraint('owner_id', 'idempotency_key', name='uq_backup_snapshots_owner_key'),
    )
    op.create_index('ix_backup_snapshots_owner_id', 'backup_snapshots', ['owner_id'])
    op.create_index('ix_backup_snapshots_state', 'backup_snapshots', ['state'])
    op.create_index('ix_backup_snapshots_owner_created', 'backup_snapshots', ['owner_id', 'created_at'])

    op.create_table(
        'backup_cleanups',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('object_path', sa.String(length=180), nullable=False),
        sa.Column('reason', sa.String(length=32), nullable=False),
        sa.Column('attempts', sa.Integer(), nullable=False),
        sa.Column('last_error', sa.String(length=200), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('object_path'),
    )


def downgrade() -> None:
    op.drop_table('backup_cleanups')
    op.drop_index('ix_backup_snapshots_owner_created', table_name='backup_snapshots')
    op.drop_index('ix_backup_snapshots_state', table_name='backup_snapshots')
    op.drop_index('ix_backup_snapshots_owner_id', table_name='backup_snapshots')
    op.drop_table('backup_snapshots')
