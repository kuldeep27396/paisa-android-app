import { router } from "expo-router";

import { myShareOf } from "@/lib/paisa/analytics/spend";
import type { ExpenseWithShares, Settlement } from "@/lib/paisa/domain/types";
import { useDb } from "@/lib/paisa/store";

import type { SyncState } from "@/lib/paisa/sync/sync";

import { LedgerRow, useMoney } from "./kit";
import { Badges } from "./SyncChip";

/** How an expense got into the book, as shown on its line. Typed by hand shows as Manual. */
export const SOURCE_LABEL: Record<ExpenseWithShares["createdBy"], string> = { manual: "Manual", voice: "Voice", receipt: "Receipt", chat: "Ask", import: "Imported", recurring: "Repeating" };

/** An expense as a ledger line: what it was, who paid, the total, and what it did to my balance. */
export function ExpenseLine({ expense, showGroup, last, sync }: { expense: ExpenseWithShares; showGroup?: boolean; last?: boolean; sync?: SyncState }) {
  const db = useDb();
  const money = useMoney();
  const meId = db.settings.meId ?? "";
  const payer = db.people.find((p) => p.id === expense.payerPersonId);
  const group = db.groups.find((g) => g.id === expense.groupId);
  const mine = myShareOf(expense, meId);
  const iPaid = expense.payerPersonId === meId;
  const lent = iPaid ? expense.amountPaise - mine : 0;
  const who = iPaid ? "You paid" : `${payer?.name ?? "Someone"} paid`;
  return (
    <LedgerRow
      date={expense.date}
      title={expense.description}
      detail={showGroup && group ? `${who} in ${group.name}` : who}
      amount={money(expense.amountPaise)}
      sub={lent > 0 ? `you lent ${money(lent)}` : !iPaid && mine > 0 ? `you owe ${money(mine)}` : undefined}
      subTone={lent > 0 ? "owed" : "owe"}
      onPress={() => router.push({ pathname: "/expense/edit", params: { id: expense.id } })}
      last={last}
      badges={<Badges source={SOURCE_LABEL[expense.createdBy]} sync={sync} />}
    />
  );
}

/** A payment between two people, written the way you would say it. */
export function settlementTitle(settlement: Settlement, meId: string, nameOf: (id: string) => string): string {
  if (settlement.fromPersonId === meId) return `You paid ${nameOf(settlement.toPersonId)}`;
  if (settlement.toPersonId === meId) return `${nameOf(settlement.fromPersonId)} paid you`;
  return `${nameOf(settlement.fromPersonId)} paid ${nameOf(settlement.toPersonId)}`;
}

const WAITING: Record<string, string> = { pending: "Waiting for confirmation", rejected: "Not received" };

export function SettlementLine({ settlement, showGroup, onPress, last, sync }: { settlement: Settlement; showGroup?: boolean; onPress?: () => void; last?: boolean; sync?: SyncState }) {
  const db = useDb();
  const money = useMoney();
  const nameOf = (id: string) => db.people.find((p) => p.id === id)?.name ?? "Someone";
  const group = db.groups.find((g) => g.id === settlement.groupId);
  return (
    <LedgerRow
      date={settlement.date}
      title={settlementTitle(settlement, db.settings.meId ?? "", nameOf)}
      detail={showGroup && group ? `Payment in ${group.name}` : "Payment"}
      amount={money(settlement.amountPaise)}
      onPress={onPress}
      last={last}
      badges={<Badges extra={WAITING[settlement.status ?? "confirmed"] ?? null} sync={sync} />}
    />
  );
}
