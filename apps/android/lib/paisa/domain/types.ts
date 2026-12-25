export type SplitType = 'equal' | 'exact' | 'percent' | 'shares';
export type AccountType = 'cash' | 'bank' | 'card' | 'upi' | 'wallet';
export type ExpenseSource = 'manual' | 'voice' | 'receipt' | 'chat' | 'import' | 'recurring';
/** A payment waits as `pending` until the right person says the money arrived; only `confirmed` changes a balance. */
export type SettlementStatus = 'pending' | 'confirmed' | 'rejected';
export type Frequency = 'weekly' | 'monthly' | 'yearly';

export interface Timestamps {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Person extends Timestamps {
  id: string;
  name: string;
  color: string;
  upiId: string | null;
  isMe: boolean;
  /** The account of a friend who uses the app. Empty for a guest, who was added by name only. */
  linkedUserId?: string | null;
  username?: string | null;
}

export interface Account extends Timestamps {
  id: string;
  name: string;
  type: AccountType;
  last4: string | null;
  isDefault: boolean;
}

export interface Category extends Timestamps {
  id: string;
  name: string;
  emoji: string;
  isCustom: boolean;
  sortOrder: number;
}

export interface Group extends Timestamps {
  id: string;
  name: string;
  emoji: string | null;
  simplifyDebts: boolean;
  archived: boolean;
  /** A trip has a first and last day; both empty for an ordinary group. */
  tripStart?: string | null;
  tripEnd?: string | null;
}

export interface Expense extends Timestamps {
  id: string;
  groupId: string;
  description: string;
  amountPaise: number;
  /** Accounting currency recorded with this expense; missing on older books (falls back to book currency). */
  currency?: string;
  payerPersonId: string;
  accountId: string | null;
  categoryId: string | null;
  date: string;
  splitType: SplitType;
  note: string | null;
  createdBy: ExpenseSource;
  /** The repeating expense that wrote this one, if any. */
  recurringId?: string | null;
  /** File name of the bill photo kept on this phone. */
  receipt?: string | null;
  /** The bill's lines, when it was split by items. */
  items?: BillItem[] | null;
}

/** One line of a bill and the people who had it. */
export interface BillItem {
  id: string;
  name: string;
  amountPaise: number;
  personIds: string[];
}

/** An expense that writes itself again every week, month or year. */
export interface Recurring {
  id: string;
  groupId: string;
  description: string;
  amountPaise: number;
  payerPersonId: string;
  accountId: string | null;
  categoryId: string | null;
  split: SplitInput;
  note: string | null;
  frequency: Frequency;
  /** Date of the first occurrence; later ones are counted from it, so the 31st stays the 31st. */
  startDate: string;
  /** How many occurrences have been written so far. */
  made: number;
  paused: boolean;
  createdAt: string;
}

/** Money coming in: salary, rent received, a refund. */
export interface Income extends Timestamps {
  id: string;
  source: string;
  amountPaise: number;
  date: string;
  note: string | null;
}

/** One row per participant: `paidPaise` is the total for the payer and 0 for everyone else. */
export interface ExpenseShare {
  expenseId: string;
  personId: string;
  paidPaise: number;
  owedPaise: number;
  splitValue: number;
}

export interface ExpenseWithShares extends Expense {
  shares: ExpenseShare[];
}

export interface Settlement extends Timestamps {
  id: string;
  groupId: string;
  fromPersonId: string;
  toPersonId: string;
  amountPaise: number;
  /** Accounting currency recorded with this payment; missing on older books (falls back to book currency). */
  currency?: string;
  date: string;
  note: string | null;
  /** Missing on payments saved before confirmation existed: those count as confirmed. */
  status?: SettlementStatus;
  /** The payer has said the money left their account; the receiver has not confirmed yet. */
  payerSaidPaid?: boolean;
  /** The 12-digit UPI reference read from a payment screenshot. */
  utr?: string | null;
}

export interface Budget {
  id: string;
  categoryId: string;
  amountPaise: number;
  createdAt: string;
  updatedAt: string;
}

/** `fromPersonId` owes `toPersonId` `amountPaise`. */
export interface Debt {
  fromPersonId: string;
  toPersonId: string;
  amountPaise: number;
}

/** `values[personId]` means: equal → 1 included / 0 excluded; exact → paise; percent → %; shares → weight. */
export interface SplitInput {
  type: SplitType;
  values: Record<string, number>;
}

export interface NewExpenseInput {
  groupId: string;
  description: string;
  amountPaise: number;
  currency?: string;
  payerPersonId: string;
  accountId: string | null;
  categoryId: string | null;
  date: string;
  split: SplitInput;
  note: string | null;
  createdBy: ExpenseSource;
  recurringId?: string | null;
  receipt?: string | null;
  items?: BillItem[] | null;
}

export type UpdateExpenseInput = Omit<NewExpenseInput, 'groupId' | 'createdBy'>;

export interface NewSettlementInput {
  groupId: string;
  fromPersonId: string;
  toPersonId: string;
  amountPaise: number;
  currency?: string;
  date: string;
  note: string | null;
  status?: SettlementStatus;
  payerSaidPaid?: boolean;
  utr?: string | null;
}

/** A not-yet-saved expense parsed from speech or chat text. A null means "not understood". */
export interface ExpenseDraft {
  amountPaise: number | null;
  description: string | null;
  accountId: string | null;
  categoryId: string | null;
  payerPersonId: string | null;
  date: string | null;
  rawText: string;
}
