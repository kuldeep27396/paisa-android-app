import type { ExpenseDraft, NewExpenseInput } from '@/lib/paisa/domain/types';
import type { VoiceContext } from './context';

/** A saved quick entry is always: I paid (unless a payer was named), split equally between the group's members. */
export function draftToInput(draft: ExpenseDraft, ctx: VoiceContext): NewExpenseInput {
  if (draft.amountPaise === null || draft.amountPaise <= 0) throw new Error('Enter an amount');
  if (!ctx.groupId) throw new Error('Choose a group first');
  return {
    groupId: ctx.groupId,
    description: draft.description ?? 'Expense',
    amountPaise: draft.amountPaise,
    payerPersonId: draft.payerPersonId ?? ctx.meId,
    accountId: draft.accountId,
    categoryId: draft.categoryId,
    date: draft.date ?? ctx.today,
    split: { type: 'equal', values: Object.fromEntries(ctx.members.map((member) => [member.id, 1])) },
    note: null,
    createdBy: 'voice',
  };
}
