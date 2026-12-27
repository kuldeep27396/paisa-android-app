import { useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChipStrip } from "@/components/paisa/ChipStrip";
import { Field, Sheet, useMoney, useTone } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { readable } from "@/lib/layout";
import { budgetProgress, type BudgetStatus } from "@/lib/paisa/analytics/budgets";
import { monthLabel, rangeOfMonth } from "@/lib/paisa/analytics/ranges";
import { paiseToInputValue, parseToPaise } from "@/lib/paisa/domain/money";
import * as svc from "@/lib/paisa/services";
import { act, useDb } from "@/lib/paisa/store";
import { todayIso } from "@/lib/paisa/utils/date";
import { useThemeColors } from "@/lib/theme";

export default function Budgets() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const money = useMoney();
  const t = useTone();
  const c = useThemeColors();
  const [open, setOpen] = useState(false);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [amountText, setAmountText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const categories = svc.categories(db);
  const today = todayIso();
  const statuses = budgetProgress(svc.expenses(db).filter((e) => svc.activeGroups(db).some((g) => g.id === e.groupId)), db.budgets, db.settings.meId ?? "", today, db.settings.monthStartDay)
    .filter((s) => categories.some((cat) => cat.id === s.categoryId));
  const existing = db.budgets.find((b) => b.categoryId === categoryId);

  const start = (id: string | null) => {
    const budget = db.budgets.find((b) => b.categoryId === id);
    setCategoryId(id);
    setAmountText(budget ? paiseToInputValue(budget.amountPaise) : "");
    setError(null);
    setOpen(true);
  };
  const save = () => {
    if (!categoryId) return setError("Choose a category");
    try {
      const paise = parseToPaise(amountText);
      act((d) => svc.setBudget(d, categoryId, paise));
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enter an amount");
    }
  };

  const renderBudget = ({ item }: { item: BudgetStatus }) => {
    const category = categories.find((cat) => cat.id === item.categoryId);
    const color = item.status === "over" ? t.owe : item.status === "near" ? t.near : c.primary;
    const left = item.budgetPaise - item.spentPaise;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${category?.name} budget, ${money(item.spentPaise)} of ${money(item.budgetPaise)} used`}
        onPress={() => start(item.categoryId)}
        className="gap-stack px-margin py-item active:bg-secondary"
      >
        <View className="flex-row items-baseline justify-between gap-item">
          <Text className="flex-1 text-[17px] leading-[22px] text-foreground">
            {category?.emoji} {category?.name}
          </Text>
          <Text className="text-[15px] leading-[20px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {money(item.spentPaise)} of {money(item.budgetPaise)}
          </Text>
        </View>
        <View className="h-[8px] overflow-hidden rounded-full bg-secondary">
          <View style={{ width: `${Math.min(100, Math.max(2, item.usedRatio * 100))}%`, backgroundColor: color }} className="h-[8px] rounded-full" />
        </View>
        <Text className="text-[13px] leading-[18px]" style={{ color: item.status === "ok" ? c.mutedForeground : color }}>
          {left >= 0 ? `${money(left)} left` : `${money(-left)} over`}
        </Text>
      </Pressable>
    );
  };

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={statuses}
        keyExtractor={(status) => status.categoryId}
        renderItem={renderBudget}
        ListHeaderComponent={
          <Text className="px-margin pb-stack text-[15px] leading-[20px] text-muted-foreground">
            Your share of spending in {monthLabel(rangeOfMonth(today, db.settings.monthStartDay))}, against what you planned.
          </Text>
        }
        ListEmptyComponent={
          <Text className="px-margin pt-group text-center text-[17px] leading-[22px] text-muted-foreground">
            No budgets yet. Set one for a category to see how the month is going.
          </Text>
        }
        ListFooterComponent={
          <View className="px-margin pt-group">
            <Button variant="tinted" className="min-h-[52px]" onPress={() => start(categories.find((cat) => !db.budgets.some((b) => b.categoryId === cat.id))?.id ?? null)}>
              Set a budget
            </Button>
          </View>
        }
        contentContainerStyle={{ ...readable, paddingTop: 8, paddingBottom: insets.bottom + 32 }}
      />
      <Sheet open={open} onClose={() => setOpen(false)} title="Monthly budget">
        <Field label="Category">
          <ChipStrip items={categories} idOf={(cat) => cat.id} labelOf={(cat) => `${cat.emoji} ${cat.name}`} selectedId={categoryId} onSelect={start} />
        </Field>
        <Field label="Amount per month" error={error}>
          <Input value={amountText} onChangeText={setAmountText} placeholder="0.00" keyboardType="decimal-pad" inputMode="decimal" className="min-h-[52px] text-[22px] font-semibold" />
        </Field>
        <Button onPress={save} className="min-h-[52px]">
          Save budget
        </Button>
        {existing ? (
          <Button
            variant="ghost"
            onPress={() => {
              act((d) => svc.removeBudget(d, existing.categoryId));
              setOpen(false);
            }}
          >
            Remove this budget
          </Button>
        ) : null}
      </Sheet>
    </View>
  );
}
