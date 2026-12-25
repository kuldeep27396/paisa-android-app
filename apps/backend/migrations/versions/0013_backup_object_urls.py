"""Add nullable object_url columns for Vercel Blob private object references

Revision ID: 0013
Revises: 0012
"""
from alembic import op
import sqlalchemy as sa


revision = '0013'
down_revision = '0012'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('backup_snapshots', sa.Column('object_url', sa.String(length=500), nullable=True))
    op.add_column('backup_cleanups', sa.Column('object_url', sa.String(length=500), nullable=True))


def downgrade() -> None:
    op.drop_column('backup_cleanups', 'object_url')
    op.drop_column('backup_snapshots', 'object_url')
