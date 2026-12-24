"""Google accounts have a confirmed email address

Revision ID: 0006
Revises: 0005
"""
from alembic import op


revision = '0006'
down_revision = '0005'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("UPDATE users SET email_verified = true WHERE provider = 'google' AND email IS NOT NULL")


def downgrade() -> None:
    pass