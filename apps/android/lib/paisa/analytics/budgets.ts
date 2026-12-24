import type { Budget, ExpenseWithShares } from '@/lib/paisa/domain/types';
import { monthRangeOf } from '@/lib/paisa/utils/date';
import { inRange, myShareOf } from './spend';

export type BudgetStatusKind = 'ok' | 'near' | 'over';

export interface BudgetStatus {
  categoryId: string;
  budgetPaise: number;
  spentPaise: number;
  /** Spent divided by budget. */
  usedRatio: number;
  status: BudgetStatusKind;
}

/** Progress of every budget in the calendar month containing `referenceIso`. */
export function budgetProgress(
  expenses: ExpenseWithShares[],
  budgets: Budget[],
  personId: string,
  referenceIso: string,
): BudgetStatus[] {
  const range = { ...monthRangeOf(referenceIso), label: 'month' };
  return budgets.map((budget) => {
    const spentPaise = expenses.reduce(
      (sum, expense) =>
        !expense.deletedAt && expense.categoryId === budget.categoryId && inRange(expense.date, range)
          ? sum + myShareOf(expense, personId)
          : sum,
      0,
    );
    const usedRatio = spentPaise / budget.amountPaise;
    return {
      categoryId: budget.categoryId,
      budgetPaise: budget.amountPaise,
      spentPaise,
      usedRatio,
      status: usedRatio >= 1 ? 'over' : usedRatio >= 0.8 ? 'near' : 'ok',
    };
  });
}
