import { Redirect, router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { HeaderActions, SegmentedControl } from "@/components/native";
import { ExpenseLine, SettlementLine } from "@/components/paisa/lines";
import { PendingPayments } from "@/components/paisa/PendingPayments";
import { UpiSheet } from "@/components/paisa/UpiSheet";
import { Avatar, ConfirmSheet, Icon, ListRow, Sheet, shortDate, useMoney, useTone } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast, useToastClearance } from "@/components/ui/Toast";
import { shareMessage } from "@/lib/device/upi";
import { useT } from "@/lib/i18n";
import { readable } from "@/lib/layout";
import { groupSummaryText, tripSummary } from "@/lib/paisa/extras";
import type { Debt, ExpenseWithShares, Person, Settlement } from "@/lib/paisa/domain/types";
import * as svc from "@/lib/paisa/services";
import { isGuest } from "@/lib/paisa/social";
import { useSyncStates } from "@/lib/sync";
import { act, actWith, useDb } from "@/lib/paisa/store";
import { useThemeColors } from "@/lib/theme";

type Tab = "expenses" | "balances" | "members";
type Row =
  | { kind: "expense"; key: string; at: string; expense: ExpenseWithShares }
  | { kind: "payment"; key: string; at: string; settlement: Settlement }
  | { kind: "debt"; key: string; debt: Debt }
  | { kind: "member"; key: string; person: Person };

const TABS: { label: string; value: Tab }[] = [
  { label: "Expenses", value: "expenses" },
  { label: "Balances", value: "balances" },
  { label: "Members", value: "members" },
];

export default function GroupScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const insets = useSafeAreaInsets();
  const money = useMoney();
  const t = useTone();
  const c = useThemeColors();
  const toast = useToast();
  useToastClearance(76);
  const [tab, setTab] = useState<Tab>("expenses");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [payment, setPayment] = useState<Settlement | null>(null);
  const [upiDebt, setUpiDebt] = useState<Debt | null>(null);
  const [sharing, setSharing] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const tr = useT();
  const syncStates = useSyncStates();

  const group = svc.groupById(db, id);
  if (!group) return <Redirect href="/groups" />;

  const meId = db.settings.meId ?? "";
  const members = svc.groupMembers(db, id);
  const balances = svc.groupBalances(db, id);
  const myNet = balances.net[meId] ?? 0;
  const nameOf = (personId: string) => (personId === meId ? "You" : db.people.find((p) => p.id === personId)?.name ?? "Someone");

  const rows: Row[] =
    tab === "expenses"
      ? [
          ...svc.groupExpenses(db, id).map((expense): Row => ({ kind: "expense", key: expense.id, at: `${expense.date} ${expense.createdAt}`, expense })),
          ...svc.groupSettlements(db, id).map((settlement): Row => ({ kind: "payment", key: settlement.id, at: `${settlement.date} ${settlement.createdAt}`, settlement })),
        ].sort((a, b) => ("at" in b ? b.at : "").localeCompare("at" in a ? a.at : ""))
      : tab === "balances"
        ? balances.shown.map((debt): Row => ({ kind: "debt", key: `${debt.fromPersonId}-${debt.toPersonId}`, debt }))
        : members.map((person): Row => ({ kind: "member", key: person.id, person }));

  const removeMember = (person: Person) => {
    const blocker = svc.memberBlocker(db, id, person.id);
    if (blocker) {
      toast.show({ message: `${person.name} can't leave yet. ${blocker}`, symbol: "exclamationmark.triangle" });
      return;
    }
    act((current) => svc.removeMember(current, id, person.id));
    toast.show({ message: `${person.name} removed`, action: { label: "Undo", onPress: () => act((current) => svc.addMember(current, id, person.id)) } });
  };

  const addNewPerson = () => {
    if (!newName.trim()) return;
    const { person } = actWith((current) => svc.addPerson(current, { name: newName }));
    act((current) => svc.addMember(current, id, person.id));
    setNewName("");
    setAdding(false);
  };

  const settle = (debt?: Debt) =>
    router.push({
      pathname: "/settlement/new",
      params: debt ? { groupId: id, from: debt.fromPersonId, to: debt.toPersonId, amount: String(debt.amountPaise) } : { groupId: id },
    });

  const renderRow = ({ item, index }: { item: Row; index: number }) => {
    const last = index === rows.length - 1;
    if (item.kind === "expense") return <ExpenseLine expense={item.expense} last={last} sync={syncStates[item.expense.id]} />;
    if (item.kind === "payment") return <SettlementLine settlement={item.settlement} onPress={() => setPayment(item.settlement)} last={last} sync={syncStates[item.settlement.id]} />;
    if (item.kind === "debt") {
      const { debt } = item;
      const mine = debt.fromPersonId === meId || debt.toPersonId === meId;
      // UPI works in rupees only, and only for a debt I am part of.
      const upi = mine && db.settings.currencyCode === "INR";
      return (
        <ListRow
          title={debt.fromPersonId === meId ? `You owe ${nameOf(debt.toPersonId)}` : `${nameOf(debt.fromPersonId)} owes ${debt.toPersonId === meId ? "you" : nameOf(debt.toPersonId)}`}
          detail={upi ? (debt.fromPersonId === meId ? "Tap to pay with UPI" : "Tap to request on UPI") : "Tap to record the payment"}
          trailing={
            <Text className="text-[17px] font-semibold leading-[22px] text-foreground" style={{ fontVariant: ["tabular-nums"], color: mine ? (debt.toPersonId === meId ? t.owed : t.owe) : c.foreground }}>
              {money(debt.amountPaise)}
            </Text>
          }
          chevron
          last={last}
          onPress={() => (upi ? setUpiDebt(debt) : settle(debt))}
        />
      );
    }
    const net = balances.net[item.person.id] ?? 0;
    return (
      <ListRow
        leading={<Avatar person={item.person} />}
        title={item.person.isMe ? `${item.person.name} (you)` : item.person.name}
        detail={`${item.person.isMe ? "" : isGuest(item.person) ? "Guest · " : "On Paisa · "}${net > 0 ? `gets back ${money(net)}` : net < 0 ? `owes ${money(-net)}` : "settled up"}`}
        trailing={
          item.person.isMe ? undefined : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove ${item.person.name} from the group`}
              onPress={() => removeMember(item.person)}
              className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60"
            >
              <Icon name="minus.circle" size={22} color={c.mutedForeground} />
            </Pressable>
          )
        }
        last={last}
      />
    );
  };

  const trip = tripSummary(db, id);
  const summary = sharing ? groupSummaryText(db, id) : "";
  const outsiders = svc.people(db).filter((p) => !members.some((m) => m.id === p.id));

  const header = (
    <View className="gap-inset px-margin pb-item pt-stack">
      {group.archived ? (
        <View className="flex-row items-center gap-item rounded-control border border-border bg-card px-inset py-stack">
          <Text className="flex-1 text-[15px] leading-[20px] text-foreground">This group is archived and left out of your totals.</Text>
          <Pressable accessibilityRole="button" onPress={() => act((current) => svc.updateGroup(current, id, { archived: false }))} className="min-h-[44px] justify-center active:opacity-60">
            <Text className="text-[15px] font-semibold text-primary">Unarchive</Text>
          </Pressable>
        </View>
      ) : null}
      <View>
        <Text className="text-[13px] leading-[18px] text-muted-foreground">{myNet > 0 ? "You are owed" : myNet < 0 ? "You owe" : "In this group"}</Text>
        <Text
          className="text-[34px] font-bold leading-[41px] tracking-tight text-foreground"
          style={{ fontVariant: ["tabular-nums"], color: myNet > 0 ? t.owed : myNet < 0 ? t.owe : c.foreground }}
        >
          {myNet === 0 ? "All settled" : money(Math.abs(myNet))}
        </Text>
      </View>
      {trip && group.tripStart && group.tripEnd ? (
        <View className="gap-inline rounded-control border border-border bg-card px-inset py-item">
          <Text className="text-[13px] leading-[18px] text-muted-foreground">{`${shortDate(group.tripStart)} to ${shortDate(group.tripEnd)} · ${trip.days} ${trip.days === 1 ? "day" : "days"}`}</Text>
          <Text className="text-[17px] font-semibold leading-[22px] text-foreground" style={{ fontVariant: ["tabular-nums"] }}>{`Trip total ${money(trip.totalPaise)}`}</Text>
          {trip.totalPaise > 0
            ? trip.perPerson.map((entry) => (
                <View key={entry.personId} className="flex-row items-center justify-between">
                  <Text raw className="flex-1 text-[15px] leading-[20px] text-foreground">{nameOf(entry.personId)}</Text>
                  <Text className="text-[15px] leading-[20px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{money(entry.sharePaise)}</Text>
                </View>
              ))
            : null}
        </View>
      ) : null}
      <SegmentedControl options={TABS} value={tab} onChange={setTab} />
    </View>
  );
  const top = (
    <View>
      <PendingPayments groupId={id} />
      {header}
    </View>
  );

  const empty = (
    <View className="items-center gap-stack px-margin pt-group">
      <Text className="text-center text-[17px] leading-[22px] text-muted-foreground">
        {tab === "expenses" ? "No expenses here yet. Add the first one below." : "Nobody owes anybody. All settled."}
      </Text>
    </View>
  );

  const footer =
    tab === "balances" ? (
      <View className="gap-stack px-margin pt-group">
        {members.length > 1 ? (
          <Button variant="tinted" className="min-h-[52px]" onPress={() => settle()}>
            Record a payment
          </Button>
        ) : null}
        {group.simplifyDebts ? <Text className="text-center text-[13px] leading-[18px] text-muted-foreground">Showing the fewest payments that settle everyone.</Text> : null}
      </View>
    ) : tab === "members" ? (
      <View className="gap-stack px-margin pt-group">
        <Button variant="tinted" className="min-h-[52px]" onPress={() => setAdding(true)}>
          Add someone
        </Button>
        <Button variant="ghost" className="min-h-[44px]" onPress={() => router.push({ pathname: "/friends/add", params: { groupId: id } })}>
          Invite with a link
        </Button>
        <Text className="text-center text-[13px] leading-[18px] text-muted-foreground">A guest is someone added by name only. They can join later with an invite link and take over their place.</Text>
      </View>
    ) : undefined;

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: `${group.emoji ?? ""} ${group.name}`.trim() }} />
      <HeaderActions
        actions={[
          {
            icon: "ellipsis.circle",
            label: "More",
            menu: [
              { label: "Share summary", icon: "square.and.arrow.up", onPress: () => { setShareNote(null); setSharing(true); } },
              { label: "Edit group", icon: "pencil", onPress: () => router.push({ pathname: "/group/edit", params: { id } }) },
              {
                label: group.simplifyDebts ? "Show every debt" : "Simplify debts",
                icon: "arrow.triangle.2.circlepath",
                onPress: () => act((current) => svc.updateGroup(current, id, { simplifyDebts: !group.simplifyDebts })),
              },
              {
                label: group.archived ? "Unarchive" : "Archive",
                icon: "archivebox",
                onPress: () => act((current) => svc.updateGroup(current, id, { archived: !group.archived })),
              },
              { label: "Delete group", icon: "trash", destructive: true, onPress: () => setConfirmDelete(true) },
            ],
          },
        ]}
      />
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={renderRow}
        ListHeaderComponent={top}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ ...readable, paddingBottom: 32 }}
      />
      <View className="border-t-hairline border-border bg-background px-margin pt-item" style={{ paddingBottom: insets.bottom + 12 }}>
        <Button className="min-h-[52px]" onPress={() => router.push({ pathname: "/add", params: { groupId: id } })}>
          Add expense
        </Button>
      </View>

      <UpiSheet debt={upiDebt} groupId={id} groupName={group.name} onClose={() => setUpiDebt(null)} onRecordManually={settle} />

      <ConfirmSheet
        open={confirmDelete}
        title="Delete this group?"
        message={`${group.name} and everything in it will be hidden from all your totals. This can't be undone here.`}
        confirmLabel="Delete group"
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          act((current) => svc.deleteGroup(current, id));
          router.replace("/groups");
        }}
      />

      <Sheet open={sharing} onClose={() => setSharing(false)} title="Share summary">
        <Text className="text-[15px] leading-[20px] text-muted-foreground">For friends who don't have Paisa. It leaves your phone only when you send it.</Text>
        <View className="rounded-control border border-border bg-card px-inset py-item">
          <Text raw selectable className="text-[15px] leading-[22px] text-foreground">{summary}</Text>
        </View>
        {shareNote ? <Text className="text-[13px] leading-[18px] text-muted-foreground">{shareNote}</Text> : null}
        <Button
          className="min-h-[52px]"
          onPress={async () => {
            const sent = await shareMessage(summary);
            if (sent) setSharing(false);
            else setShareNote(tr("Sending works in the installed app. For now, press and hold the summary to copy it."));
          }}
        >
          Send summary
        </Button>
      </Sheet>

      <Sheet open={adding} onClose={() => setAdding(false)} title="Add someone">
        {outsiders.map((person) => (
          <Pressable
            key={person.id}
            accessibilityRole="button"
            onPress={() => {
              act((current) => svc.addMember(current, id, person.id));
              setAdding(false);
            }}
            className="min-h-[52px] flex-row items-center gap-item active:opacity-60"
          >
            <Avatar person={person} />
            <View className="flex-1">
              <Text raw className="text-[17px] leading-[22px] text-foreground">{person.name}</Text>
              <Text className="text-[13px] leading-[18px] text-muted-foreground">{isGuest(person) ? "Guest" : "On Paisa"}</Text>
            </View>
            <Icon name="plus.circle" size={22} color={c.primary} />
          </Pressable>
        ))}
        <View className="gap-stack">
          <Text className="text-[13px] font-semibold text-muted-foreground">Someone new, as a guest</Text>
          <Input value={newName} onChangeText={setNewName} placeholder="Their name" autoCapitalize="words" onSubmitEditing={addNewPerson} returnKeyType="done" className="min-h-[52px] text-[17px]" />
          <Button onPress={addNewPerson} disabled={!newName.trim()} className={newName.trim() ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
            Add to group
          </Button>
        </View>
      </Sheet>

      <Sheet open={!!payment} onClose={() => setPayment(null)} title="Payment">
        {payment ? (
          <>
            <Text className="text-[17px] leading-[22px] text-foreground">
              {nameOf(payment.fromPersonId)} paid {payment.toPersonId === meId ? "you" : nameOf(payment.toPersonId)} {money(payment.amountPaise)}
              {payment.note ? `. ${payment.note}` : ""}
            </Text>
            {payment.status === "pending" ? <Text className="text-[15px] leading-[20px] text-muted-foreground">Waiting for confirmation. It does not change any balance yet.</Text> : null}
            {payment.status === "rejected" ? <Text className="text-[15px] leading-[20px] text-destructive">Marked as not received, so it does not change any balance.</Text> : null}
            {payment.utr ? <Text selectable className="text-[15px] leading-[20px] text-muted-foreground">{`UPI reference ${payment.utr}`}</Text> : null}
            <Button
              variant="tinted"
              className="min-h-[52px]"
              onPress={() => {
                const gone = payment.id;
                act((current) => svc.deleteSettlement(current, gone));
                setPayment(null);
                toast.show({ message: "Payment deleted", action: { label: "Undo", onPress: () => act((current) => svc.restoreSettlement(current, gone)) } });
              }}
            >
              Delete this payment
            </Button>
          </>
        ) : null}
      </Sheet>
    </View>
  );
}
