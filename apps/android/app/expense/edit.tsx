import { Redirect, router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DateField, HeaderActions, SegmentedControl } from "@/components/native";
import { ChipStrip } from "@/components/paisa/ChipStrip";
import { ItemsSheet } from "@/components/paisa/ItemsSheet";
import { Avatar, Field, Icon, Pill, Sheet } from "@/components/paisa/kit";
import { ReceiptField } from "@/components/paisa/ReceiptField";
import { Button } from "@/components/ui/Button";
import { SlideToConfirm } from "@/components/ui/SlideToConfirm";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { success, tick } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { paiseToInputValue, parseToPaise } from "@/lib/paisa/domain/money";
import { defaultSplitValues } from "@/lib/paisa/domain/splits";
import type { BillItem, Frequency, SplitInput, SplitType } from "@/lib/paisa/domain/types";
import * as x from "@/lib/paisa/extras";
import { useT } from "@/lib/i18n";
import * as svc from "@/lib/paisa/services";
import { parseInputText, summariseSplit, toInputTexts } from "@/lib/paisa/splitEditorModel";
import { act, actWith, getDb, useDb } from "@/lib/paisa/store";
import { useSession } from "@/lib/session";
import { api, messageOf } from "@/services/api";
import { isValidIsoDate, parseIsoDate, todayIso, toIsoDate } from "@/lib/paisa/utils/date";
import { markVoiceDraftSaved } from "@/lib/paisa/voice/pendingEdit";
import { ruleParseExpense } from "@/lib/paisa/voice/ruleParser";
import { tokenizeTranscript } from "@/lib/paisa/voice/tokenize";
import { useThemeColors } from "@/lib/theme";

const SPLIT_OPTIONS: { label: string; value: SplitType }[] = [
  { label: "Equally", value: "equal" },
  { label: "Amounts", value: "exact" },
  { label: "Percent", value: "percent" },
  { label: "Shares", value: "shares" },
];

const REPEAT_OPTIONS: { label: string; value: "never" | Frequency }[] = [
  { label: "Never", value: "never" },
  { label: "Weekly", value: "weekly" },
  { label: "Monthly", value: "monthly" },
  { label: "Yearly", value: "yearly" },
];
const REPEATS: Record<Frequency, string> = { weekly: "Repeats every week", monthly: "Repeats every month", yearly: "Repeats every year" };

type Params = {
  id?: string; groupId?: string; amount?: string; description?: string; accountId?: string; categoryId?: string; payer?: string; date?: string;
  /** Set when the form opens on a draft read from a voice clip or a bill photo: it must be checked and confirmed, never saved on its own. */
  review?: "voice" | "receipt"; splitType?: SplitType; included?: string; sample?: string; draftCurrency?: string; receipt?: string;
  /** Set when editing one card from a multi-draft voice review so saving removes only that card on return. */
  voiceDraftKey?: string;
  /** The lines read from a bill photo, as JSON: `[{ name, amountPaise }]`. */
  items?: string;
};

/** Bill lines from a draft start with everyone in the group on each line; the person then says who had what. */
function draftItems(raw: string | undefined, memberIds: string[]): BillItem[] | null {
  if (!raw) return null;
  try {
    const lines = JSON.parse(raw) as { name?: unknown; amountPaise?: unknown }[];
    const items = lines.flatMap((line, index) =>
      typeof line.name === "string" && typeof line.amountPaise === "number" && Number.isInteger(line.amountPaise) && line.amountPaise > 0
        ? [{ id: `draft-${index}`, name: line.name, amountPaise: line.amountPaise, personIds: memberIds }]
        : [],
    );
    return items.length ? items : null;
  } catch {
    return null;
  }
}
const SPLIT_TYPES: readonly SplitType[] = ["equal", "exact", "percent", "shares"];

export default function ExpenseEdit() {
  const params = useLocalSearchParams<Params>();
  const db = useDb();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const c = useThemeColors();
  const currency = svc.currencyOf(db);

  // What the form starts from: the saved expense, or what was typed on the quick entry screen.
  const [initial] = useState(() => {
    const start = getDb();
    const existing = params.id ? svc.expenses(start).find((e) => e.id === params.id) : undefined;
    const groups = svc.activeGroups(start);
    const groupId = existing?.groupId ?? groups.find((g) => g.id === params.groupId)?.id ?? groups.find((g) => g.id === start.settings.defaultGroupId)?.id ?? groups[0]?.id ?? "";
    const memberIds = svc.groupMembers(start, groupId).map((m) => m.id);
    const meId = start.settings.meId ?? "";
    const splitType: SplitType = existing?.splitType ?? (params.splitType && SPLIT_TYPES.includes(params.splitType) ? params.splitType : "equal");
    // A draft may name who shared it; anyone it did not name starts left out, and the person can tick them back in.
    const named = (params.included ?? "").split(",").filter((id) => memberIds.includes(id));
    const values = existing
      ? Object.fromEntries(memberIds.map((id) => [id, existing.shares.find((s) => s.personId === id)?.splitValue ?? 0]))
      : splitType === "equal" && named.length > 0
        ? Object.fromEntries(memberIds.map((id) => [id, named.includes(id) ? 1 : 0]))
        : defaultSplitValues(splitType, memberIds);
    return {
      existing,
      groupId,
      amountText: existing ? paiseToInputValue(existing.amountPaise) : params.amount ? paiseToInputValue(Number(params.amount)) : "",
      description: existing?.description ?? params.description ?? "",
      payerId: existing?.payerPersonId ?? (params.payer && memberIds.includes(params.payer) ? params.payer : memberIds.includes(meId) ? meId : memberIds[0] ?? ""),
      accountId: existing ? existing.accountId : params.accountId || svc.accounts(start).find((a) => a.isDefault)?.id || null,
      categoryId: existing ? existing.categoryId : params.categoryId || null,
      date: existing?.date ?? (params.date && isValidIsoDate(params.date) ? params.date : todayIso()),
      note: existing?.note ?? "",
      splitType,
      texts: toInputTexts(splitType, values),
      items: existing ? (existing.items ?? null) : draftItems(params.items, memberIds),
    };
  });

  const [groupId, setGroupId] = useState(initial.groupId);
  const [amountText, setAmountText] = useState(initial.amountText);
  const [description, setDescription] = useState(initial.description);
  const [payerId, setPayerId] = useState(initial.payerId);
  const [accountId, setAccountId] = useState<string | null>(initial.accountId);
  const [categoryId, setCategoryId] = useState<string | null>(initial.categoryId);
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note);
  const [splitType, setSplitType] = useState<SplitType>(initial.splitType);
  const [texts, setTexts] = useState<Record<string, string>>(initial.texts);
  const [error, setError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [repeat, setRepeat] = useState<"never" | Frequency>("never");
  const [items, setItems] = useState<BillItem[] | null>(initial.items);
  const [itemsOpen, setItemsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportDetails, setReportDetails] = useState("");
  const [reporting, setReporting] = useState(false);
  const session = useSession();
  const [receipt, setReceipt] = useState<string | null>(initial.existing?.receipt ?? params.receipt ?? null);
  const t = useT();

  const editing = !!initial.existing;
  const review = !editing && (params.review === "voice" || params.review === "receipt") ? params.review : null;
  if (params.id && !svc.expenses(db).some((e) => e.id === params.id)) return <Redirect href="/" />;

  const repeats = db.recurring.find((r) => r.id === initial.existing?.recurringId);
  const groups = svc.activeGroups(db);
  const members = svc.groupMembers(db, groupId);
  const memberIds = members.map((m) => m.id);

  let amountPaise = 0;
  try {
    amountPaise = amountText.trim() ? parseToPaise(amountText) : 0;
  } catch {
    amountPaise = 0;
  }
  const parsed = Object.fromEntries(memberIds.map((id) => [id, parseInputText(splitType, texts[id] ?? "")]));
  const split: SplitInput = { type: splitType, values: Object.fromEntries(memberIds.map((id) => [id, parsed[id] ?? 0])) };

  const changeGroup = (next: string) => {
    const ids = svc.groupMembers(db, next).map((m) => m.id);
    const meId = db.settings.meId ?? "";
    setGroupId(next);
    setPayerId(ids.includes(meId) ? meId : ids[0] ?? "");
    setSplitType("equal");
    setItems(null);
    setTexts(toInputTexts("equal", defaultSplitValues("equal", ids)));
  };
  const changeSplitType = (next: SplitType) => {
    setSplitType(next);
    setItems(null);
    setTexts(toInputTexts(next, defaultSplitValues(next, memberIds)));
    setError(null);
  };

  const save = () => {
    setError(null);
    setAmountError(null);
    let paise: number;
    try {
      paise = parseToPaise(amountText);
    } catch (e) {
      setAmountError(e instanceof Error ? e.message : "Enter an amount");
      return;
    }
    if (paise <= 0) {
      setAmountError("Enter an amount more than zero");
      return;
    }
    if (memberIds.some((id) => parsed[id] === null)) {
      setError("One of the split boxes is not a number");
      return;
    }
    // A new expense with no category picked takes one from its description ("petrol" is Transport).
    const guessed =
      categoryId ?? (initial.existing ? null : ruleParseExpense(tokenizeTranscript(description), { today: date, meId: db.settings.meId ?? "", groupId, accounts: [], categories: svc.categories(db), members: [] }).categoryId);
    const input = { description: description.trim() || "Expense", amountPaise: paise, payerPersonId: payerId, accountId, categoryId: guessed, date, split, note: note.trim() || null, receipt, items };
    try {
      let savedId = initial.existing?.id;
      if (savedId) act((current) => svc.updateExpense(current, initial.existing!.id, input));
      else savedId = actWith((current) => svc.createExpense(current, { ...input, groupId, createdBy: review ?? "manual" })).expense.id;
      const id = savedId;
      if (repeat !== "never" && !repeats) act((current) => x.repeatExpense(current, id, repeat).db);
      markVoiceDraftSaved(params.voiceDraftKey);
      success();
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  const sendExpenseReport = async () => {
    const id = initial.existing?.id;
    if (!id) return;
    if (!session) {
      toast.show({ message: "Sign in to report this expense." });
      return;
    }
    setReporting(true);
    try {
      await api.report({ targetUserId: null, kind: "expense", referenceId: id, details: reportDetails.trim() || null });
      setReportOpen(false);
      setReportDetails("");
      toast.show({ message: "Report sent. We'll review it." });
    } catch (e) {
      toast.show({ message: messageOf(e) });
    } finally {
      setReporting(false);
    }
  };

  const remove = () => {
    const id = initial.existing?.id;
    if (!id) return;
    act((current) => svc.deleteExpense(current, id));
    toast.show({ message: "Expense deleted", action: { label: "Undo", onPress: () => act((current) => svc.restoreExpense(current, id)) } });
    router.back();
  };

  const duplicate = () => {
    const id = initial.existing?.id;
    if (!id) return;
    const { expense } = actWith((current) => x.duplicateExpense(current, id, todayIso()));
    toast.show({ message: "Copied to today", action: { label: "Undo", onPress: () => act((current) => svc.deleteExpense(current, expense.id)) } });
    router.back();
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Stack.Screen options={{ title: t(editing ? "Edit expense" : review ? "Check this draft" : "New expense") }} />
      {editing ? <HeaderActions actions={[{ icon: "doc.on.doc", label: "Duplicate", onPress: duplicate }, { icon: "trash", label: "Delete", onPress: remove }]} /> : null}
      <ScrollView
        className="bg-background"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ ...readable, paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}
      >
        {review ? (
          <View className="gap-stack rounded-control border border-gold/40 bg-card px-inset py-item">
            <View className="flex-row">
              <Pill label="AI draft" kind="gold" />
            </View>
            <Text className="text-[15px] leading-[20px] text-foreground">
              {review === "voice" ? "This is what was understood from what you said." : "This is what was read from the bill photo."} Check every field and change anything that is wrong. Nothing is saved until you confirm.
            </Text>
            {params.sample === "1" ? (
              <Text className="text-[13px] leading-[18px] text-muted-foreground">Demo mode: no server is connected yet, so this is a stand-in draft, not a real reading.</Text>
            ) : null}
            {params.draftCurrency && params.draftCurrency !== currency.code ? (
              <Text className="text-[13px] leading-[18px] text-destructive">{`The draft was in ${params.draftCurrency}. Paisa keeps your book in ${currency.code}, so check the amount.`}</Text>
            ) : null}
          </View>
        ) : null}
        <Field label={review ? `Amount (${currency.code})` : "Amount"} error={amountError}>
          <Input
            value={amountText}
            onChangeText={setAmountText}
            placeholder="0.00"
            keyboardType="decimal-pad"
            inputMode="decimal"
            className="min-h-[64px] text-[28px] font-semibold"
            accessibilityLabel="Amount"
          />
        </Field>
        <Field label="What was it for?">
          <Input value={description} onChangeText={setDescription} placeholder="Groceries, dinner, rent" autoCapitalize="sentences" className="min-h-[52px] text-[17px]" />
        </Field>

        {!editing && groups.length > 1 ? (
          <Field label="Group">
            <ChipStrip items={groups} idOf={(g) => g.id} labelOf={(g) => `${g.emoji ?? ""} ${g.name}`.trim()} selectedId={groupId} onSelect={changeGroup} />
          </Field>
        ) : null}

        {members.length > 1 ? (
          <Field label="Paid by">
            <ChipStrip items={members} idOf={(m) => m.id} labelOf={(m) => (m.isMe ? "You" : m.name)} selectedId={payerId} onSelect={setPayerId} />
          </Field>
        ) : null}

        <Field label="Paid with">
          <ChipStrip
            items={svc.accounts(db)}
            idOf={(a) => a.id}
            labelOf={(a) => (a.last4 ? `${a.name} ${a.last4}` : a.name)}
            selectedId={accountId}
            onSelect={(id) => setAccountId(id === accountId ? null : id)}
          />
        </Field>

        <Field label="Category">
          <ChipStrip
            items={svc.categories(db)}
            idOf={(cat) => cat.id}
            labelOf={(cat) => `${cat.emoji} ${cat.name}`}
            selectedId={categoryId}
            onSelect={(id) => setCategoryId(id === categoryId ? null : id)}
          />
        </Field>

        <DateField label="Date" value={parseIsoDate(date)} onChange={(next) => setDate(toIsoDate(next))} />

        {repeats ? (
          <Text className="text-[15px] leading-[20px] text-muted-foreground">{`${REPEATS[repeats.frequency]}${repeats.paused ? " (paused)" : ""}. Change it under More, Repeating expenses.`}</Text>
        ) : (
          <Field label="Repeat">
            <SegmentedControl options={REPEAT_OPTIONS} value={repeat} onChange={setRepeat} />
          </Field>
        )}

        {members.length > 1 ? (
          <Field label="Split" error={error}>
            <SegmentedControl options={SPLIT_OPTIONS} value={splitType} onChange={changeSplitType} />
            <View>
              {members.map((member) => {
                const included = (parsed[member.id] ?? 0) > 0;
                const label = member.isMe ? "You" : member.name;
                if (splitType === "equal") {
                  return (
                    <Pressable
                      key={member.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: included }}
                      accessibilityLabel={label}
                      onPress={() => {
                        tick();
                        setTexts((prev) => ({ ...prev, [member.id]: included ? "0" : "1" }));
                      }}
                      className="min-h-[52px] flex-row items-center gap-item active:opacity-60"
                    >
                      <Avatar person={member} size={32} />
                      <Text className="flex-1 text-[17px] leading-[22px] text-foreground">{label}</Text>
                      <Icon name={included ? "checkmark.circle.fill" : "circle"} size={24} color={included ? c.primary : c.mutedForeground} />
                    </Pressable>
                  );
                }
                return (
                  <View key={member.id} className="min-h-[56px] flex-row items-center gap-item">
                    <Avatar person={member} size={32} />
                    <Text className="flex-1 text-[17px] leading-[22px] text-foreground">{label}</Text>
                    <Input
                      value={texts[member.id] ?? ""}
                      onChangeText={(next) => setTexts((prev) => ({ ...prev, [member.id]: next }))}
                      keyboardType="decimal-pad"
                      inputMode="decimal"
                      selectTextOnFocus
                      accessibilityLabel={`${label}, ${splitType === "exact" ? "amount" : splitType === "percent" ? "percent" : "shares"}`}
                      className="w-[112px] text-right text-[17px]"
                    />
                  </View>
                );
              })}
            </View>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">{summariseSplit(amountPaise, split, currency)}</Text>
            <Button variant="tinted" className="min-h-[52px]" onPress={() => setItemsOpen(true)}>
              {items?.length ? `Split by items (${items.length})` : "Split by items"}
            </Button>
          </Field>
        ) : error ? (
          <Text className="text-[13px] text-destructive">{error}</Text>
        ) : null}

        <Field label="Note">
          <Input value={note} onChangeText={setNote} placeholder="Optional" className="min-h-[52px] text-[17px]" />
        </Field>

        <ReceiptField value={receipt} onChange={setReceipt} />

        {review ? (
          <SlideToConfirm label="Slide to add expense" onConfirm={save} />
        ) : (
          <Button onPress={save} className="min-h-[52px]">
            {editing ? "Save changes" : "Save expense"}
          </Button>
        )}

        {editing && members.length > 1 ? (
          <Button variant="ghost" className="min-h-[44px]" onPress={() => setReportOpen(true)}>
            Report this expense
          </Button>
        ) : null}
      </ScrollView>
      <Sheet open={reportOpen} onClose={() => setReportOpen(false)} title="Report this expense">
        <Text className="text-[17px] leading-[22px] text-foreground">
          Your report goes to the owner of Paisa for review. The expense itself is not attached — only what you write here.
        </Text>
        <Field label="What happened? (optional)">
          <Input
            value={reportDetails}
            onChangeText={setReportDetails}
            placeholder="What happened?"
            multiline
            numberOfLines={4}
            textAlignVertical="top"
            accessibilityLabel="What happened"
            className="min-h-[96px] text-[17px]"
          />
        </Field>
        <Button className="min-h-[52px]" disabled={reporting} onPress={() => void sendExpenseReport()}>
          {reporting ? "Sending…" : "Send report"}
        </Button>
        <Button variant="ghost" className="min-h-[44px]" onPress={() => setReportOpen(false)}>
          Cancel
        </Button>
      </Sheet>
      <ItemsSheet
        open={itemsOpen}
        onClose={() => setItemsOpen(false)}
        members={members}
        initial={items}
        initialTotalPaise={amountPaise}
        onApply={(next, result) => {
          setItems(next);
          setAmountText(paiseToInputValue(result.totalPaise));
          setSplitType("exact");
          setTexts(toInputTexts("exact", Object.fromEntries(memberIds.map((id) => [id, result.owed[id] ?? 0]))));
          setError(null);
        }}
      />
    </KeyboardAvoidingView>
  );
}
