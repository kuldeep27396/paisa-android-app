import { useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DateField } from "@/components/native";
import { Field, LedgerRow, Sheet, useMoney, useTone } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast, useToastClearance } from "@/components/ui/Toast";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { monthLabel, rangeOfMonth } from "@/lib/paisa/analytics/ranges";
import { parseToPaise } from "@/lib/paisa/domain/money";
import { addIncome, deleteIncome, incomes, monthMoney, restoreIncome } from "@/lib/paisa/extras";
import { act, useDb } from "@/lib/paisa/store";
import { parseIsoDate, todayIso, toIsoDate } from "@/lib/paisa/utils/date";
import { useThemeColors } from "@/lib/theme";

export default function IncomeScreen() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const money = useMoney();
  const t = useTone();
  const c = useThemeColors();
  const toast = useToast();
  useToastClearance(76);
  const [adding, setAdding] = useState(false);
  const [source, setSource] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);

  const today = todayIso();
  const flow = monthMoney(db, today);
  const list = [...incomes(db)].sort((a, b) => (b.date === a.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)));

  const save = () => {
    try {
      const amountPaise = parseToPaise(amount);
      act((current) => addIncome(current, { source, amountPaise, date, note: null }).db);
      success();
      setAdding(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  const remove = (id: string) => {
    act((current) => deleteIncome(current, id));
    toast.show({ message: "Income removed", action: { label: "Undo", onPress: () => act((current) => restoreIncome(current, id)) } });
  };

  const header = (
    <View className="gap-inline px-margin pb-inset pt-stack">
      <Text className="text-[13px] leading-[18px] text-muted-foreground">{`Left in ${monthLabel(rangeOfMonth(today, db.settings.monthStartDay))}`}</Text>
      <Text className="text-[34px] font-bold leading-[41px] tracking-tight" style={{ fontVariant: ["tabular-nums"], color: flow.incomePaise === 0 ? c.foreground : flow.leftPaise >= 0 ? t.owed : t.owe }}>
        {money(flow.leftPaise)}
      </Text>
      <Text className="text-[15px] leading-[20px] text-muted-foreground">{`${money(flow.incomePaise)} came in, ${money(flow.spentPaise)} spent`}</Text>
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <View className="flex-1 bg-background">
        <FlatList
          data={list}
          keyExtractor={(income) => income.id}
          renderItem={({ item, index }) => (
            <LedgerRow date={item.date} title={item.source} detail="Tap to remove" amount={money(item.amountPaise)} onPress={() => remove(item.id)} last={index === list.length - 1} />
          )}
          ListHeaderComponent={header}
          ListEmptyComponent={
            <Text className="px-margin pt-item text-center text-[17px] leading-[22px] text-muted-foreground">
              Add your salary or other money coming in to see what is left each month.
            </Text>
          }
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ ...readable, paddingBottom: 32 }}
        />
        <View className="border-t-hairline border-border bg-background px-margin pt-item" style={{ paddingBottom: insets.bottom + 12 }}>
          <Button
            className="min-h-[52px]"
            onPress={() => {
              setSource("");
              setAmount("");
              setDate(todayIso());
              setError(null);
              setAdding(true);
            }}
          >
            Add income
          </Button>
        </View>
      </View>
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add income">
        <Field label="Amount" error={error}>
          <Input value={amount} onChangeText={setAmount} placeholder="0.00" keyboardType="decimal-pad" inputMode="decimal" autoFocus accessibilityLabel="Income amount" className="min-h-[56px] text-[22px] font-semibold" />
        </Field>
        <Field label="Where from?">
          <Input value={source} onChangeText={setSource} placeholder="Salary, rent, refund" autoCapitalize="sentences" accessibilityLabel="Income source" className="min-h-[52px] text-[17px]" />
        </Field>
        <DateField label="Date" value={parseIsoDate(date)} onChange={(next) => setDate(toIsoDate(next))} />
        <Button className="min-h-[52px]" onPress={save}>
          Save income
        </Button>
      </Sheet>
    </KeyboardAvoidingView>
  );
}
