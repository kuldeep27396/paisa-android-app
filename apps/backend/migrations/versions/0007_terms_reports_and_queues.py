"""Terms acceptance, who blocked whom, reports, rate hits and the deletion queue status

Revision ID: 0007
Revises: 0006
"""
from alembic import op
import sqlalchemy as sa


revision = '0007'
down_revision = '0006'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('users', sa.Column('terms_accepted_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('friendships', sa.Column('blocked_by_id', sa.String(length=36), nullable=True))
    with op.batch_alter_table('account_deletion_requests') as batch:
        batch.add_column(sa.Column('status', sa.String(length=16), nullable=False, server_default='pending'))
        batch.add_column(sa.Column('fulfilled_at', sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column('handled_user_id', sa.String(length=36), nullable=True))
    op.create_table('rate_hits',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('key', sa.String(length=320), nullable=False),
        sa.Column('action', sa.String(length=32), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_rate_hits_key'), 'rate_hits', ['key'], unique=False)
    op.create_index(op.f('ix_rate_hits_action'), 'rate_hits', ['action'], unique=False)
    op.create_table('reports',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('reporter_id', sa.String(length=36), nullable=False),
        sa.Column('target_user_id', sa.String(length=36), nullable=True),
        sa.Column('kind', sa.String(length=16), nullable=False),
        sa.Column('reference_id', sa.String(length=64), nullable=True),
        sa.Column('details', sa.Text(), nullable=True),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['reporter_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_reports_reporter_id'), 'reports', ['reporter_id'], unique=False)
    op.create_index(op.f('ix_reports_target_user_id'), 'reports', ['target_user_id'], unique=False)
    op.create_index(op.f('ix_reports_status'), 'reports', ['status'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_reports_status'), table_name='reports')
    op.drop_index(op.f('ix_reports_target_user_id'), table_name='reports')
    op.drop_index(op.f('ix_reports_reporter_id'), table_name='reports')
    op.drop_table('reports')
    op.drop_index(op.f('ix_rate_hits_action'), table_name='rate_hits')
    op.drop_index(op.f('ix_rate_hits_key'), table_name='rate_hits')
    op.drop_table('rate_hits')
    with op.batch_alter_table('account_deletion_requests') as batch:
        batch.drop_column('handled_user_id')
        batch.drop_column('fulfilled_at')
        batch.drop_column('status')
    op.drop_column('friendships', 'blocked_by_id')
    op.drop_column('users', 'terms_accepted_at')
