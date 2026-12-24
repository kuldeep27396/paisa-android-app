import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChipStrip } from "@/components/paisa/ChipStrip";
import { Chip, Field, Icon, useMoney } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { modelGenerate, useModelStatus } from "@/lib/device/model";
import { DICTATION_MESSAGES, useDictation } from "@/lib/device/useDictation";
import { success, tick } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { hasGaps, refineDraft } from "@/lib/paisa/ai/extract";
import type { ExpenseDraft } from "@/lib/paisa/domain/types";
import * as svc from "@/lib/paisa/services";
import { act, actWith, useDb, useSampleMode } from "@/lib/paisa/store";
import { parseIsoDate, todayIso } from "@/lib/paisa/utils/date";
import type { VoiceContext } from "@/lib/paisa/voice/context";
import { ruleParseExpense } from "@/lib/paisa/voice/ruleParser";
import { draftToInput } from "@/lib/paisa/voice/saveDraft";
import { tokenizeTranscript } from "@/lib/paisa/voice/tokenize";
import { useLanguage } from "@/lib/i18n";
import { useThemeColors } from "@/lib/theme";

// English wording by default; the Hinglish example shows only when the app is set to Hindi. Both are understood either way.
const EXAMPLES = ["two fifty groceries cash", "200 petrol", "1200 dinner yesterday"];
const EXAMPLES_HI = ["two fifty groceries cash", "do sau ka petrol", "1200 dinner yesterday"];

export default function QuickEntry() {
  const params = useLocalSearchParams<{ groupId?: string }>();
  const db = useDb();
  const insets = useSafeAreaInsets();
  const money = useMoney();
  const toast = useToast();
  const language = useLanguage();
  const c = useThemeColors();
  const groups = svc.activeGroups(db);
  const [text, setText] = useState("");
  const [chosenGroup, setChosenGroup] = useState<string | null>(params.groupId ?? null);
  const [error, setError] = useState<string | null>(null);

  const groupId = groups.find((g) => g.id === chosenGroup)?.id ?? groups.find((g) => g.id === db.settings.defaultGroupId)?.id ?? groups[0]?.id ?? null;
  const members = groupId ? svc.groupMembers(db, groupId) : [];
  const accounts = svc.accounts(db);
  const categories = svc.categories(db);
  const ctx: VoiceContext = { today: todayIso(), meId: db.settings.meId ?? "", groupId, accounts, categories, members };
  const ruleDraft = text.trim() ? ruleParseExpense(tokenizeTranscript(text), ctx) : null;
  // Store screenshots show the microphone as it looks in the installed app.
  const micReady = useSampleMode();
  const dictation = useDictation((heard) => {
    setText(heard);
    setError(null);
  });

  // The rules' draft is on screen at once. If the AI model is on this phone it may then fill in what the rules
  // could not (never the amount), and that only counts for the sentence it was asked about.
  const generate = modelGenerate(useModelStatus());
  const canRefine = generate !== null && !dictation.listening && ruleDraft?.amountPaise != null && hasGaps(ruleDraft);
  const [refined, setRefined] = useState<{ text: string; groupId: string | null; draft: ExpenseDraft } | null>(null);
  useEffect(() => {
    if (!canRefine || !generate || !ruleDraft) return;
    let current = true;
    const timer = setTimeout(() => {
      refineDraft(generate, ruleDraft, ctx).then((merged) => {
        if (current) setRefined({ text, groupId, draft: merged });
      });
    }, 700);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // Re-run only when the sentence or the group changes; the draft and context are derived from them.
  }, [text, groupId, canRefine]);
  const draft = ruleDraft && refined && refined.text === text && refined.groupId === groupId ? refined.draft : ruleDraft;
  const defaultAccount = accounts.find((a) => a.isDefault) ?? null;
  const payerIsMe = !draft?.payerPersonId || draft.payerPersonId === ctx.meId;
  const accountId = draft ? draft.accountId ?? (payerIsMe ? defaultAccount?.id ?? null : null) : null;

  const account = accounts.find((a) => a.id === accountId);
  const category = categories.find((cat) => cat.id === draft?.categoryId);
  const payer = members.find((m) => m.id === draft?.payerPersonId);
  const date = draft?.date ?? ctx.today;
  const dateLabel = date === ctx.today ? "Today" : parseIsoDate(date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

  const save = () => {
    if (!draft) return;
    try {
      const { expense } = actWith((current) => svc.createExpense(current, draftToInput({ ...draft, accountId }, ctx)));
      success();
      toast.show({
        message: `${expense.description} saved, ${money(expense.amountPaise)}`,
        action: { label: "Undo", onPress: () => act((current) => svc.deleteExpense(current, expense.id)) },
      });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  const edit = () => {
    if (!groupId) return;
    router.replace({
      pathname: "/expense/edit",
      params: {
        groupId,
        amount: draft?.amountPaise != null ? String(draft.amountPaise) : "",
        description: draft?.description && draft.description !== "Expense" ? draft.description : "",
        accountId: accountId ?? "",
        categoryId: draft?.categoryId ?? "",
        payer: draft?.payerPersonId ?? "",
        date,
      },
    });
  };

  const facts: [string, string][] = draft
    ? [
        ["Category", category ? `${category.emoji} ${category.name}` : "None"],
        ["Paid by", payer && !payer.isMe ? payer.name : "You"],
        ["Paid with", account?.name ?? "Not set"],
        ["Date", dateLabel],
        ["Split", members.length > 1 ? `Equally between ${members.length}` : "Just you"],
      ]
    : [];

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView
        className="bg-background"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ ...readable, paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 16 }}
      >
        <TextInput
          value={text}
          onChangeText={(next) => {
            setText(next);
            setError(null);
          }}
          multiline
          placeholder="two fifty groceries hdfc card"
          placeholderTextColor={c.mutedForeground}
          accessibilityLabel="Describe the expense"
          className="min-h-[96px] rounded-control bg-input px-inset py-item text-[22px] leading-[28px] text-foreground"
          style={{ textAlignVertical: "top" }}
        />

        <View className="flex-row items-center gap-item">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={dictation.listening ? "Stop listening" : "Speak the expense"}
            accessibilityState={{ disabled: !dictation.available }}
            disabled={!dictation.available}
            onPress={() => {
              tick();
              if (dictation.listening) dictation.stop();
              else dictation.start();
            }}
            className={
              !(dictation.available || micReady)
                ? "min-h-[56px] min-w-[56px] items-center justify-center rounded-full bg-secondary opacity-40"
                : dictation.listening
                  ? "min-h-[56px] min-w-[56px] items-center justify-center rounded-full bg-destructive active:opacity-80"
                  : "min-h-[56px] min-w-[56px] items-center justify-center rounded-full bg-primary active:opacity-80"
            }
          >
            <Icon
              name={dictation.listening ? "stop.fill" : "mic.fill"}
              android={dictation.listening ? "stop" : "mic"}
              size={26}
              color={!(dictation.available || micReady) ? c.foreground : dictation.listening ? c.destructiveForeground : c.primaryForeground}
            />
          </Pressable>
          <View className="flex-1">
            <Text className="text-[15px] leading-[20px] text-foreground">
              {!(dictation.available || micReady)
                ? "Speaking works in the installed app"
                : dictation.listening
                  ? "Listening… tap to stop"
                  : dictation.problem
                    ? DICTATION_MESSAGES[dictation.problem]
                    : "Tap and say it. Your voice stays on this phone."}
            </Text>
            {dictation.problem === "denied" ? (
              <Pressable accessibilityRole="button" onPress={() => Linking.openSettings()} className="min-h-[44px] justify-center self-start active:opacity-60">
                <Text className="text-[15px] font-semibold text-primary">Open settings</Text>
              </Pressable>
            ) : dictation.problem === "needs-language" ? (
              <Pressable accessibilityRole="button" onPress={dictation.getLanguage} className="min-h-[44px] justify-center self-start active:opacity-60">
                <Text className="text-[15px] font-semibold text-primary">Get the speech pack</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {!draft ? (
          <View className="gap-stack">
            <Text className="text-[13px] font-semibold text-muted-foreground">
              {language === "hi" ? "Write it the way you'd say it, in English or Hinglish" : "Write it the way you'd say it"}
            </Text>
            <View className="flex-row flex-wrap gap-stack">
              {(language === "hi" ? EXAMPLES_HI : EXAMPLES).map((example) => (
                <Chip key={example} label={example} onPress={() => setText(example)} />
              ))}
            </View>
          </View>
        ) : (
          <View className="gap-inset rounded-card bg-card p-inset">
            {draft.amountPaise != null ? (
              <View>
                <Text className="text-[34px] font-bold leading-[41px] tracking-tight text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
                  {money(draft.amountPaise)}
                </Text>
                <Text className="text-[17px] leading-[22px] text-foreground">{draft.description}</Text>
              </View>
            ) : (
              <Text className="text-[17px] leading-[22px] text-foreground">
                Didn't catch an amount. Add a number, like 250 or two hundred.
              </Text>
            )}
            <View>
              {facts.map(([label, value]) => (
                <View key={label} className="min-h-[32px] flex-row items-center justify-between gap-item">
                  <Text className="text-[15px] leading-[20px] text-muted-foreground">{label}</Text>
                  <Text className="flex-1 text-right text-[15px] leading-[20px] text-foreground">{value}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {groups.length > 1 ? (
          <Field label="Group">
            <ChipStrip items={groups} idOf={(g) => g.id} labelOf={(g) => `${g.emoji ?? ""} ${g.name}`.trim()} selectedId={groupId} onSelect={setChosenGroup} />
          </Field>
        ) : null}

        {error ? <Text className="text-[15px] text-destructive">{error}</Text> : null}

        <View className="gap-stack">
          <Button onPress={save} disabled={draft?.amountPaise == null} className={draft?.amountPaise != null ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
            Save
          </Button>
          <Button variant="tinted" onPress={edit} className="min-h-[52px]">
            {draft ? "Edit the details" : "Fill in a form instead"}
          </Button>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
