import type { Debt, ExpenseWithShares, Settlement } from './types';

export interface GroupBalances {
  /** Netted "A owes B" list. */
  pairwise: Debt[];
  /** Per person: positive = is owed, negative = owes. Always sums to zero. */
  net: Record<string, number>;
}

/**
 * Balances are a projection, never stored. An expense share is an edge
 * "participant owes payer"; a payment is the reverse edge "recipient owes payer",
 * so paying someone back cancels the debt.
 */
export function computeGroupBalances(expenses: ExpenseWithShares[], settlements: Settlement[]): GroupBalances {
  const owed: Record<string, Record<string, number>> = {};
  const net: Record<string, number> = {};

  const addEdge = (from: string, to: string, amount: number) => {
    if (from === to || amount === 0) return;
    (owed[from] ??= {});
    owed[from][to] = (owed[from][to] ?? 0) + amount;
  };

  for (const expense of expenses) {
    if (expense.deletedAt) continue;
    for (const share of expense.shares) {
      if (share.owedPaise <= 0) continue;
      addEdge(share.personId, expense.payerPersonId, share.owedPaise);
      net[share.personId] = (net[share.personId] ?? 0) - share.owedPaise;
      net[expense.payerPersonId] = (net[expense.payerPersonId] ?? 0) + share.owedPaise;
    }
  }

  for (const settlement of settlements) {
    // A payment nobody has confirmed yet has not moved any money as far as the book knows.
    if (settlement.deletedAt || (settlement.status && settlement.status !== 'confirmed')) continue;
    addEdge(settlement.toPersonId, settlement.fromPersonId, settlement.amountPaise);
    net[settlement.fromPersonId] = (net[settlement.fromPersonId] ?? 0) + settlement.amountPaise;
    net[settlement.toPersonId] = (net[settlement.toPersonId] ?? 0) - settlement.amountPaise;
  }

  const pairwise: Debt[] = [];
  const seen = new Set<string>();
  for (const a of Object.keys(owed)) {
    for (const b of Object.keys(owed[a] ?? {})) {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ab = owed[a]?.[b] ?? 0;
      const ba = owed[b]?.[a] ?? 0;
      const diff = ab - ba;
      if (diff > 0) pairwise.push({ fromPersonId: a, toPersonId: b, amountPaise: diff });
      else if (diff < 0) pairwise.push({ fromPersonId: b, toPersonId: a, amountPaise: -diff });
    }
  }
  pairwise.sort((x, y) => x.fromPersonId.localeCompare(y.fromPersonId) || x.toPersonId.localeCompare(y.toPersonId));
  return { pairwise, net };
}

/** Net position each person ends up with after `debts` are paid (positive = is owed). */
export function netPositionAfter(debts: Debt[]): Record<string, number> {
  const net: Record<string, number> = {};
  for (const { fromPersonId, toPersonId, amountPaise } of debts) {
    net[fromPersonId] = (net[fromPersonId] ?? 0) - amountPaise;
    net[toPersonId] = (net[toPersonId] ?? 0) + amountPaise;
  }
  return net;
}

/**
 * Greedy min-cash-flow: match the largest debtor with the largest creditor, transfer the
 * smaller of the two, repeat. At most n-1 transfers that reproduce every net position.
 */
export function simplifyDebts(net: Record<string, number>): Debt[] {
  const entries = Object.entries(net);
  const debtors = entries.filter(([, v]) => v < 0).map(([personId, v]) => ({ personId, amount: -v }))
    .sort((a, b) => b.amount - a.amount || a.personId.localeCompare(b.personId));
  const creditors = entries.filter(([, v]) => v > 0).map(([personId, v]) => ({ personId, amount: v }))
    .sort((a, b) => b.amount - a.amount || a.personId.localeCompare(b.personId));

  const result: Debt[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    if (!debtor || !creditor) break;
    const pay = Math.min(debtor.amount, creditor.amount);
    result.push({ fromPersonId: debtor.personId, toPersonId: creditor.personId, amountPaise: pay });
    debtor.amount -= pay;
    creditor.amount -= pay;
    if (debtor.amount === 0) i++;
    if (creditor.amount === 0) j++;
  }
  return result;
}

export interface FriendTotal {
  personId: string;
  /** Positive = they owe me, negative = I owe them. */
  netPaise: number;
}

/** Across many groups: for each friend, the net of every pairwise debt that involves me. */
export function computeFriendTotals(pairwiseLists: Debt[][], meId: string): FriendTotal[] {
  const totals: Record<string, number> = {};
  for (const list of pairwiseLists) {
    for (const debt of list) {
      if (debt.fromPersonId === meId) totals[debt.toPersonId] = (totals[debt.toPersonId] ?? 0) - debt.amountPaise;
      else if (debt.toPersonId === meId) totals[debt.fromPersonId] = (totals[debt.fromPersonId] ?? 0) + debt.amountPaise;
    }
  }
  return Object.entries(totals)
    .filter(([, v]) => v !== 0)
    .map(([personId, netPaise]) => ({ personId, netPaise }))
    .sort((a, b) => Math.abs(b.netPaise) - Math.abs(a.netPaise) || a.personId.localeCompare(b.personId));
}
