import { router } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTabBarClearance } from "@/components/floating-tab-bar";
import { ExpenseLine, SettlementLine } from "@/components/paisa/lines";
import { Avatar, Chip, Icon, Kicker, ListRow, SectionTitle, StatusScrim, useMoney, useTone } from "@/components/paisa/kit";
import { PendingPayments } from "@/components/paisa/PendingPayments";
import { OfflineBanner } from "@/components/paisa/remote";
import { SyncChip } from "@/components/paisa/SyncChip";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useCardReport } from "@/lib/cards";
import { budgetProgress } from "@/lib/paisa/analytics/budgets";
import { monthLabel, rangeThisMonth } from "@/lib/paisa/analytics/ranges";
import { totalShare } from "@/lib/paisa/analytics/spend";
import type { ExpenseWithShares, Settlement } from "@/lib/paisa/domain/types";
import { backupReminderDue, snoozeBackupReminder } from "@/lib/paisa/extras";
import { insightsForMonth } from "@/lib/paisa/insights";
import * as svc from "@/lib/paisa/services";
import { act, useDb } from "@/lib/paisa/store";
import { isSoloGroup } from "@/lib/paisa/sync/sync";
import { todayIso } from "@/lib/paisa/utils/date";
import { usePullToSync, useSyncStates } from "@/lib/sync";
import { useThemeColors } from "@/lib/theme";

type Feed = "all" | "solo" | "shared";
const FEEDS: { label: string; value: Feed }[] = [
  { label: "All", value: "all" },
  { label: "Just me", value: "solo" },
  { label: "Shared", value: "shared" },
];

type Entry = { kind: "expense"; at: string; expense: ExpenseWithShares } | { kind: "payment"; at: string; settlement: Settlement };

export default function Home() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const money = useMoney();
  const t = useTone();
  const c = useThemeColors();
  const [feed, setFeed] = useState<Feed>("all");
  const syncStates = useSyncStates();
  const pull = usePullToSync();

  const today = todayIso();
  const meId = db.settings.meId ?? "";
  const activeIds = new Set(svc.activeGroups(db).map((g) => g.id));
  const expenses = svc.expenses(db).filter((e) => activeIds.has(e.groupId));
  const settlements = svc.settlements(db).filter((s) => activeIds.has(s.groupId));
  const totals = svc.totalsForMe(db);
  const period = rangeThisMonth(today, db.settings.monthStartDay);
  const spent = totalShare(expenses, meId, period);
  const alerts = budgetProgress(expenses, db.budgets, meId, today, db.settings.monthStartDay).filter((b) => b.status !== "ok");
  const notes = insightsForMonth(db, today).filter((i) => i.kind === "month_change" || i.kind === "top_category").slice(0, 2);

  const friends = totals.friends.filter((f) => f.netPaise !== 0).sort((a, b) => Math.abs(b.netPaise) - Math.abs(a.netPaise)).slice(0, 5);
  const backupDue = backupReminderDue(db, today);
  const cards = useCardReport(today);

  // "Just me" is what I spent on myself; "Shared" is everything in a group with someone else in it.
  const soloIds = new Set(svc.activeGroups(db).filter((g) => isSoloGroup(db, g.id)).map((g) => g.id));
  const inFeed = (groupId: string) => feed === "all" || (feed === "solo") === soloIds.has(groupId);
  const net = totals.owedToMe - totals.iOwe;
  const anything = expenses.length + settlements.length > 0;

  const recent: Entry[] = [
    ...expenses.filter((e) => inFeed(e.groupId)).map((expense): Entry => ({ kind: "expense", at: `${expense.date} ${expense.createdAt}`, expense })),
    ...settlements.filter((s) => inFeed(s.groupId)).map((settlement): Entry => ({ kind: "payment", at: `${settlement.date} ${settlement.createdAt}`, settlement })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, feed === "all" ? 5 : 20);

  const header = (
    <View>
      <View style={{ paddingTop: insets.top + 8 }} className="px-margin">
        <View className="flex-row items-center justify-between">
          <Text className="flex-1 text-[15px] leading-[20px] text-muted-foreground">
            Hello, {svc.me(db)?.name ?? "there"}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search expenses"
            onPress={() => router.push("/search")}
            className="min-h-[44px] min-w-[44px] items-end justify-center active:opacity-60"
          >
            <Icon name="magnifyingglass" size={22} />
          </Pressable>
        </View>
        <SyncChip ink={c.foreground} quiet={c.mutedForeground} />

        {/* The one figure the screen is for, with room around it. */}
        <View className="items-center pb-group pt-group">
          <Kicker>Net balance</Kicker>
          <Text
            mono
            accessibilityLabel={`Net balance ${net < 0 ? "minus " : ""}${money(Math.abs(net))}`}
            className="pt-stack text-4xl font-bold leading-[46px] tracking-tight"
            style={{ color: net > 0 ? t.owed : net < 0 ? t.owe : c.foreground }}
          >
            {`${net > 0 ? "+" : net < 0 ? "−" : ""}${money(Math.abs(net))}`}
          </Text>
          <Text className="pt-inline text-[13px] leading-[18px] text-muted-foreground">
            {net > 0 ? "Overall, you are owed" : net < 0 ? "Overall, you owe" : "You're all settled up"}
          </Text>
        </View>

        <View className="flex-row gap-item">
          <View className="flex-1 gap-inline rounded-card border border-border bg-card px-inset py-item">
            <Kicker>You are owed</Kicker>
            <Text mono className="text-[20px] font-semibold leading-[26px]" style={{ color: t.owed }}>
              {money(totals.owedToMe)}
            </Text>
          </View>
          <View className="flex-1 gap-inline rounded-card border border-border bg-card px-inset py-item">
            <Kicker>You owe</Kicker>
            <Text mono className="text-[20px] font-semibold leading-[26px]" style={{ color: t.owe }}>
              {money(totals.iOwe)}
            </Text>
          </View>
        </View>
        <View className="mt-item flex-row items-center justify-between rounded-card border border-border bg-card px-inset py-item">
          <Kicker className="flex-1">{`Spent in ${monthLabel(period)}`}</Kicker>
          <Text mono className="text-[17px] font-semibold leading-[22px] text-foreground">
            {money(spent)}
          </Text>
        </View>
      </View>

      <View className="mx-margin mt-item flex-row gap-stack">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add an expense by typing it the way you would say it"
          onPress={() => router.push("/quick")}
          className="min-h-[56px] flex-1 flex-row items-center gap-item rounded-card border border-border bg-card px-inset active:bg-secondary"
        >
          <Icon name="square.and.pencil" size={22} />
          <View className="flex-1 py-stack">
            <Text className="text-[15px] font-semibold leading-[20px] text-foreground">Write it the way you'd say it</Text>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">two fifty groceries hdfc card</Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Photo of a bill"
          onPress={() => router.push("/receipt")}
          className="min-h-[56px] min-w-[56px] items-center justify-center rounded-card border border-border bg-card active:bg-secondary"
        >
          <Icon name="camera" android="photo_camera" size={22} />
        </Pressable>
      </View>

      <OfflineBanner />
      <PendingPayments />

      <Pressable
        accessibilityRole="button"
        onPress={() => router.push(cards.chosen ? "/insights" : "/cards")}
        className="mx-margin mt-stack min-h-[56px] flex-row items-center gap-item rounded-card border border-border bg-card px-inset py-item active:bg-secondary"
      >
        <Icon name="creditcard" android="credit_card" size={22} />
        <View className="flex-1">
          <Text className="text-[15px] font-semibold leading-[20px] text-foreground">
            {!cards.chosen
              ? "Which credit cards do you have?"
              : cards.bestPaise > 0
                ? `Your cards could have given back about ${money(cards.bestPaise)} this month`
                : "Your credit cards"}
          </Text>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            {!cards.chosen
              ? "See what they could save you. No card numbers."
              : cards.suggestion
                ? `${cards.suggestion.card.name} would add about ${money(cards.suggestion.extraPaise)}`
                : "See which card to use for what"}
          </Text>
        </View>
        <Icon name="chevron.right" size={16} color={c.meta} />
      </Pressable>

      {backupDue ? (
        <View className="mx-margin mt-stack gap-stack rounded-control border border-border bg-card px-inset py-item">
          <View className="flex-row items-start gap-item">
            <Icon name="exclamationmark.triangle" size={20} color={t.near} />
            <Text className="flex-1 text-[15px] leading-[20px] text-foreground">It's been a while since your last backup. Your records live only on this phone, so a lost phone means lost records.</Text>
          </View>
          <View className="flex-row gap-stack">
            <Button className="min-h-[44px] flex-1" onPress={() => router.push("/backup")}>
              Back up now
            </Button>
            <Button variant="ghost" className="min-h-[44px]" onPress={() => act((current) => snoozeBackupReminder(current, today))}>
              Later
            </Button>
          </View>
        </View>
      ) : null}

      {alerts.map((alert) => {
        const category = db.categories.find((cat) => cat.id === alert.categoryId);
        return (
          <Pressable
            key={alert.categoryId}
            accessibilityRole="button"
            onPress={() => router.push("/budgets")}
            className="mx-margin mt-stack min-h-[44px] flex-row items-center gap-item rounded-control border border-border bg-card px-inset py-stack active:bg-secondary"
          >
            <Icon name="exclamationmark.triangle" size={20} color={alert.status === "over" ? t.owe : t.near} />
            <Text className="flex-1 text-[15px] leading-[20px] text-foreground">
              {alert.status === "over"
                ? `${category?.name ?? "A category"} is ${money(alert.spentPaise - alert.budgetPaise)} over budget`
                : `${Math.round(alert.usedRatio * 100)}% of your ${category?.name ?? ""} budget is used`}
            </Text>
          </Pressable>
        );
      })}

      {friends.length > 0 ? (
        <View>
          <SectionTitle>Friends</SectionTitle>
          {friends.map((friend, index) => {
            const person = db.people.find((p) => p.id === friend.personId);
            if (!person) return null;
            return (
              <ListRow
                key={friend.personId}
                leading={<Avatar person={person} />}
                title={person.name}
                detail={friend.netPaise > 0 ? "owes you" : "you owe"}
                trailing={
                  <Text className="text-[17px] font-semibold leading-[22px]" style={{ fontVariant: ["tabular-nums"], color: friend.netPaise > 0 ? t.owed : t.owe }}>
                    {money(Math.abs(friend.netPaise))}
                  </Text>
                }
                chevron
                last={index === friends.length - 1}
                accessibilityLabel={`${person.name}, ${friend.netPaise > 0 ? "owes you" : "you owe"} ${money(Math.abs(friend.netPaise))}`}
                onPress={() => router.push({ pathname: "/friend/[id]", params: { id: friend.personId } })}
              />
            );
          })}
        </View>
      ) : null}

      {anything ? (
        <View>
          <SectionTitle action={{ label: "All groups", onPress: () => router.push("/groups") }}>Last written</SectionTitle>
          <View className="flex-row flex-wrap gap-stack px-margin pb-stack">
            {FEEDS.map((option) => (
              <Chip key={option.value} label={option.label} selected={feed === option.value} onPress={() => setFeed(option.value)} />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );

  const empty = anything ? (
    <Text className="px-margin pt-item text-[17px] leading-[22px] text-muted-foreground">
      {feed === "solo" ? "Nothing spent just on yourself yet." : "Nothing shared with anyone yet."}
    </Text>
  ) : (
    <View className="items-center gap-stack px-margin pt-pause">
      <Text accessibilityRole="header" className="text-center text-[22px] font-bold leading-[28px] text-foreground">
        Nothing written yet
      </Text>
      <Text className="text-center text-[15px] leading-[20px] text-muted-foreground">
        Try typing: two fifty rupees groceries
      </Text>
      <Button className="mt-item min-h-[52px] self-stretch" onPress={() => router.push("/add")}>
        Add your first expense
      </Button>
    </View>
  );

  const footer =
    notes.length > 0 ? (
      <View>
        <SectionTitle action={{ label: "Insights", onPress: () => router.push("/insights") }}>This month</SectionTitle>
        <View className="gap-stack px-margin">
          {notes.map((note) => (
            <Text key={note.kind} className="text-[17px] leading-[22px] text-foreground">
              {note.text}
            </Text>
          ))}
        </View>
      </View>
    ) : undefined;

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={recent}
        keyExtractor={(item) => (item.kind === "expense" ? item.expense.id : item.settlement.id)}
        renderItem={({ item, index }) =>
          item.kind === "expense" ? (
            <ExpenseLine expense={item.expense} showGroup last={index === recent.length - 1} sync={syncStates[item.expense.id]} />
          ) : (
            <SettlementLine settlement={item.settlement} showGroup last={index === recent.length - 1} sync={syncStates[item.settlement.id]} />
          )
        }
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={c.foreground} colors={[c.foreground]} progressBackgroundColor={c.card} progressViewOffset={insets.top} />}
        contentContainerStyle={{ paddingBottom: clearance + 96 }}
      />
      <StatusScrim />
    </View>
  );
}
