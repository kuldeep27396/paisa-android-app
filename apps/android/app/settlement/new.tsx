import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DateField } from "@/components/native";
import { ChipStrip } from "@/components/paisa/ChipStrip";
import { Field, useMoney } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { paiseToInputValue, parseToPaise } from "@/lib/paisa/domain/money";
import * as svc from "@/lib/paisa/services";
import { act, actWith, useDb } from "@/lib/paisa/store";
import { parseIsoDate, todayIso, toIsoDate } from "@/lib/paisa/utils/date";

export default function NewPayment() {
  const params = useLocalSearchParams<{ groupId?: string; from?: string; to?: string; amount?: string }>();
  const db = useDb();
  const insets = useSafeAreaInsets();
  const money = useMoney();
  const toast = useToast();
  const groupId = params.groupId ?? "";
  const members = svc.groupMembers(db, groupId);
  const meId = db.settings.meId ?? "";
  const [from, setFrom] = useState<string | null>(params.from ?? (members.some((m) => m.id === meId) ? meId : null));
  const [to, setTo] = useState<string | null>(params.to ?? null);
  const [amountText, setAmountText] = useState(params.amount ? paiseToInputValue(Number(params.amount)) : "");
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const label = (id: string) => (id === meId ? "You" : members.find((m) => m.id === id)?.name ?? "");

  const save = () => {
    setError(null);
    if (!from || !to) return setError("Choose who paid and who received it");
    if (from === to) return setError("Pick two different people");
    try {
      const amountPaise = parseToPaise(amountText);
      const { settlement } = actWith((current) => svc.createSettlement(current, { groupId, fromPersonId: from, toPersonId: to, amountPaise, date, note: note.trim() || null }));
      success();
      toast.show({
        message: `${label(from)} paid ${to === meId ? "you" : label(to)} ${money(amountPaise)}`,
        action: { label: "Undo", onPress: () => act((current) => svc.deleteSettlement(current, settlement.id)) },
      });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView
        className="bg-background"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ ...readable, paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}
      >
        {members.length < 2 ? (
          <Text className="text-[17px] leading-[22px] text-muted-foreground">Add someone to this group first, then you can record payments between you.</Text>
        ) : (
          <>
            <Field label="Who paid?">
              <ChipStrip items={members} idOf={(m) => m.id} labelOf={(m) => label(m.id)} selectedId={from} onSelect={setFrom} />
            </Field>
            <Field label="Who received it?">
              <ChipStrip items={members} idOf={(m) => m.id} labelOf={(m) => label(m.id)} selectedId={to} onSelect={setTo} />
            </Field>
            <Field label="Amount" error={error}>
              <Input value={amountText} onChangeText={setAmountText} placeholder="0.00" keyboardType="decimal-pad" inputMode="decimal" className="min-h-[64px] text-[28px] font-semibold" accessibilityLabel="Amount" />
            </Field>
            <DateField label="Date" value={parseIsoDate(date)} onChange={(next) => setDate(toIsoDate(next))} />
            <Field label="Note">
              <Input value={note} onChangeText={setNote} placeholder="Optional" className="min-h-[52px] text-[17px]" />
            </Field>
            <Button onPress={save} className="min-h-[52px]">
              Save payment
            </Button>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
