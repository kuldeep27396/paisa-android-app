import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { CardSavings } from "@/components/paisa/CardSavings";
import { Icon, ListRow, SectionTitle, useMoney, useTone } from "@/components/paisa/kit";
import { Text } from "@/components/ui/Text";
import { modelGenerate, useModelStatus } from "@/lib/device/model";
import { useT } from "@/lib/i18n";
import { readable } from "@/lib/layout";
import { phraseFacts } from "@/lib/paisa/ai/guard";
import { monthLabel, rangeLastMonth, rangeOfMonth, rangeThisMonth } from "@/lib/paisa/analytics/ranges";
import { spendByCategory, spendByMonth } from "@/lib/paisa/analytics/spend";
import { monthMoney } from "@/lib/paisa/extras";
import { insightsDate, insightsForMonth, monthSummary } from "@/lib/paisa/insights";
import * as svc from "@/lib/paisa/services";
import { useDb } from "@/lib/paisa/store";
import { addDaysIso, todayIso } from "@/lib/paisa/utils/date";
import { chartHues, useThemeColors } from "@/lib/theme";

const DONUT = { size: 132, stroke: 22 };

/** 412000 paise → "4.1k": short enough to sit over a bar. */
function compact(paise: number): string {
  const rupees = paise / 100;
  if (rupees >= 10_000_000) return `${(rupees / 10_000_000).toFixed(1)}cr`;
  if (rupees >= 100_000) return `${(rupees / 100_000).toFixed(1)}L`;
  if (rupees >= 1000) return `${(rupees / 1000).toFixed(1)}k`;
  return String(Math.round(rupees));
}

export default function Insights() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const money = useMoney();
  const t = useTone();
  const tr = useT();
  const c = useThemeColors();
  const today = todayIso();
  const { monthStart } = useLocalSearchParams<{ monthStart?: string }>();
  const month = insightsDate(monthStart, today);

  const meId = db.settings.meId ?? "";
  const startDay = db.settings.monthStartDay ?? 1;
  const currentFrom = rangeThisMonth(today, startDay).from;
  const activeIds = new Set(svc.activeGroups(db).map((g) => g.id));
  const expenses = svc.expenses(db).filter((e) => activeIds.has(e.groupId));
  const categories = svc.categories(db);
  const shownRange = rangeOfMonth(month, startDay);
  const title = monthLabel(shownRange, true);
  const byCategory = spendByCategory(expenses, meId, shownRange);
  const total = byCategory.reduce((sum, entry) => sum + entry.totalPaise, 0);
  const top = byCategory.slice(0, 5);
  const rest = byCategory.slice(5).reduce((sum, entry) => sum + entry.totalPaise, 0);
  const slices = [
    ...top.map((entry, index) => {
      const category = categories.find((cat) => cat.id === entry.categoryId);
      return { key: entry.categoryId ?? "none", label: category ? `${category.emoji} ${category.name}` : "Uncategorised", paise: entry.totalPaise, color: chartHues[index] ?? chartHues[6] };
    }),
    ...(rest > 0 ? [{ key: "rest", label: "Everything else", paise: rest, color: chartHues[6] }] : []),
  ];
  const months = spendByMonth(expenses, meId, month, 6, startDay);
  const tallest = Math.max(1, ...months.map((m) => m.totalPaise));
  const notes = insightsForMonth(db, month).filter((note) => note.kind !== "month_change" && note.kind !== "top_category");

  // The plain summary shows at once; the AI model may reword it, and only with the app's own numbers.
  const summary = monthSummary(db, month);
  const generate = modelGenerate(useModelStatus());
  const canPhrase = generate !== null && total > 0;
  const [phrased, setPhrased] = useState<{ plain: string; text: string } | null>(null);
  useEffect(() => {
    if (!canPhrase || !generate) return;
    let current = true;
    phraseFacts(generate, { facts: [summary], plain: summary, maxWords: 40 }).then((result) => {
      if (current && result.aiPhrased) setPhrased({ plain: summary, text: result.text });
    });
    return () => {
      current = false;
    };
  }, [summary, canPhrase]);

  const flow = monthMoney(db, month);

  const r = (DONUT.size - DONUT.stroke) / 2;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  return (
    <View className="flex-1 bg-background">
    <ScrollView
      className="bg-background"
      contentContainerStyle={{ ...readable, paddingTop: 12, paddingBottom: insets.bottom + 32 }}
    >

      <View className="mt-stack flex-row items-center justify-between px-stack">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("Previous month")}
          onPress={() => router.setParams({ monthStart: rangeLastMonth(month, startDay).from })}
          className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60"
        >
          <Icon name="chevron.left" size={22} color={c.primary} />
        </Pressable>
        <Text className="flex-1 text-center text-[17px] font-semibold leading-[22px] text-foreground">{title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("Next month")}
          disabled={shownRange.from >= currentFrom}
          onPress={() => router.setParams({ monthStart: addDaysIso(shownRange.to, 1) })}
          className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60"
        >
          <Icon name="chevron.right" size={22} color={shownRange.from >= currentFrom ? c.border : c.primary} />
        </Pressable>
      </View>

      <Text className="mt-stack px-margin text-[22px] font-semibold leading-[28px] text-foreground">{phrased?.plain === summary ? phrased.text : summary}</Text>

      <Pressable accessibilityRole="button" onPress={() => router.push("/ask")} className="mx-margin mt-inset min-h-[52px] flex-row items-center gap-item rounded-control bg-secondary px-inset active:bg-border">
        <Icon name="bubble.left" android="chat" size={20} color={c.primary} />
        <Text className="flex-1 text-[17px] leading-[22px] text-foreground">Ask your money</Text>
        <Icon name="chevron.right" size={16} color={c.mutedForeground} />
      </Pressable>

      <Pressable accessibilityRole="button" accessibilityLabel="Income, spending and what is left" onPress={() => router.push("/income")} className="mx-margin mt-inset gap-inline rounded-control border border-border bg-card px-inset py-item active:bg-secondary">
        {(
          [
            ["Income", flow.incomePaise, c.foreground],
            ["Spent", flow.spentPaise, c.foreground],
            ["Left", flow.leftPaise, flow.incomePaise === 0 ? c.mutedForeground : flow.leftPaise >= 0 ? t.owed : t.owe],
          ] as const
        ).map(([label, paise, color]) => (
          <View key={label} className="flex-row items-center justify-between gap-stack">
            <Text className="text-[15px] leading-[20px] text-muted-foreground">{label}</Text>
            <Text className="text-[17px] font-semibold leading-[22px]" style={{ color, fontVariant: ["tabular-nums"] }} numberOfLines={1}>
              {label === "Left" && flow.incomePaise === 0 ? "Add income" : money(paise)}
            </Text>
          </View>
        ))}
      </Pressable>

      {total > 0 ? (
        <View className="mt-group flex-row items-center gap-inset px-margin">
          <Svg width={DONUT.size} height={DONUT.size} accessibilityLabel="Spending by category">
            {slices.map((slice) => {
              const length = (slice.paise / total) * circumference;
              const dash = <Circle key={slice.key} cx={DONUT.size / 2} cy={DONUT.size / 2} r={r} fill="none" stroke={slice.color} strokeWidth={DONUT.stroke} strokeDasharray={`${Math.max(0, length - 2)} ${circumference}`} strokeDashoffset={-offset} rotation={-90} origin={`${DONUT.size / 2}, ${DONUT.size / 2}`} />;
              offset += length;
              return dash;
            })}
          </Svg>
          <View className="flex-1 gap-stack">
            {slices.map((slice) => (
              <View key={slice.key} className="flex-row items-center gap-stack">
                <View style={{ backgroundColor: slice.color }} className="h-[10px] w-[10px] rounded-[3px]" />
                <Text className="flex-1 text-[15px] leading-[20px] text-foreground" numberOfLines={1}>
                  {slice.label}
                </Text>
                <Text className="text-[15px] leading-[20px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
                  {Math.round((slice.paise / total) * 100)}%
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : (
        <Text className="mt-group px-margin text-[17px] leading-[22px] text-muted-foreground">Log a few expenses to see where the money goes.</Text>
      )}

      {notes.length > 0 ? (
        <View className="mt-group">
          {notes.map((note, index) => (
            <View key={`${note.kind}-${index}`} className="flex-row items-start gap-item px-margin py-stack">
              <Icon
                name={note.severity === "warn" ? "exclamationmark.triangle" : note.severity === "good" ? "checkmark.circle" : "info.circle"}
                size={20}
                color={note.severity === "warn" ? t.near : note.severity === "good" ? t.owed : c.mutedForeground}
              />
              <Text className="flex-1 text-[17px] leading-[22px] text-foreground">{note.text}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <CardSavings month={month} manage />

      <SectionTitle>Six months</SectionTitle>
      <View className="h-[168px] flex-row items-end gap-stack px-margin" accessibilityLabel={tr(`Your spending for the six months up to ${title}`)}>
        {months.map((bucket) => {
          const current = bucket.bucketStart === shownRange.from;
          const period = monthLabel(rangeOfMonth(bucket.bucketStart, startDay), true);
          return (
            <View key={bucket.bucketStart} className="flex-1 items-center gap-inline" accessible accessibilityState={{ selected: current }} accessibilityLabel={`${tr(period)}, ${money(bucket.totalPaise)}`}>
              <Text className="text-[13px] leading-[18px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
                {bucket.totalPaise > 0 ? compact(bucket.totalPaise) : ""}
              </Text>
              <View
                style={{ height: Math.max(4, (bucket.totalPaise / tallest) * 108), backgroundColor: c.primary, opacity: current ? 1 : 0.35 }}
                className="w-full rounded-t-[6px]"
              />
              <Text className={current ? "text-[13px] font-semibold leading-[18px] text-foreground" : "text-[13px] leading-[18px] text-muted-foreground"}>{bucket.label}</Text>
            </View>
          );
        })}
      </View>

      <View className="mt-group">
        <ListRow title="Budgets" detail={db.budgets.length ? `${db.budgets.length} set for this month` : "Plan what each category should cost"} chevron last onPress={() => router.push("/budgets")} />
      </View>
    </ScrollView>
    </View>
  );
}
