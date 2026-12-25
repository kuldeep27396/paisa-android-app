import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar, Icon, Kicker, Pill, useMoney } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { SlideToConfirm } from "@/components/ui/SlideToConfirm";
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
import { aiParseExpense } from "@/lib/paisa/voice/aiParser";
import { readSpoken, spokenIsComplete, spokenToInput } from "@/lib/paisa/voice/spoken";
import { useSpeechRecognitionEvent } from "@/lib/speech";
import { useThemeColors } from "@/lib/theme";

const BARS = [0.3, 0.55, 0.8, 0.5, 1, 0.65, 0.9, 0.45, 0.75, 1, 0.6, 0.85, 0.4, 0.7, 0.95, 0.5, 0.8, 0.35, 0.6, 0.3];
const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** One line of the draft as it fills in: a tiny label and what was understood, or a dash until it is. */
function Line({ label, value, children }: { label: string; value?: string | null; children?: React.ReactNode }) {
  return (
    <View className="min-h-[44px] flex-row items-center gap-item border-b-hairline border-border py-stack">
      <Kicker className="w-[92px]">{label}</Kicker>
      <View className="flex-1 flex-row flex-wrap items-center gap-stack">
        {children ?? (
          <Text raw className={value ? "flex-1 text-[17px] leading-[22px] text-foreground" : "flex-1 text-[17px] leading-[22px] text-muted-foreground"}>
            {value ?? "—"}
          </Text>
        )}
      </View>
    </View>
  );
}

/**
 * Speak an expense. The words appear as they are heard and the draft under them fills in at the same moment:
 * amount, what it was, who paid, who shares it. Nothing is saved until the person slides to add it or edits it first.
 * The speech is turned into text by the phone itself, so it works without a server and the audio never leaves the phone.
 */
export default function VoiceExpense() {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const db = useDb();
  const insets = useSafeAreaInsets();
  const c = useThemeColors();
  const money = useMoney();
  const toast = useToast();
  const today = todayIso();
  const [text, setText] = useState("");
  const [level, setLevel] = useState(0);
  const [demo, setDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const demoTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const dictation = useDictation((heard) => {
    setText(heard);
    setError(null);
  });
  // The phone reports loudness from -2 (quiet) to 10.
  useSpeechRecognitionEvent("volumechange", (event) => setLevel(clamp((event.value + 2) / 12)));
  const listening = dictation.listening || demo;
  useEffect(() => () => {
    if (demoTimer.current) clearInterval(demoTimer.current);
  }, []);

  // Rules run synchronously and always win on amounts, people and group.
  const spoken = text.trim() ? readSpoken(db, text, today, groupId ?? null) : null;
  const group = svc.activeGroups(db).find((g) => g.id === spoken?.groupId);
  const members = spoken?.groupId ? svc.groupMembers(db, spoken.groupId) : [];

  // Once speaking stops, the optional on-device model may fill gaps (when rules found an amount)
  // or parse the sentence as a fallback (only when rules could not find an amount at all).
  // Either way, nothing is saved until the person slides to confirm.
  const modelStatus = useModelStatus();
  const generate = modelGenerate(modelStatus);
  const modelReady = generate !== null;
  const needsAiFallback = spoken !== null && spoken.draft.amountPaise === null;
  const needsAiRefine = spoken !== null && spoken.draft.amountPaise !== null && hasGaps(spoken.draft);
  const canRefine = modelReady && !listening && (needsAiFallback || needsAiRefine);
  const [refined, setRefined] = useState<{ text: string; draft: ExpenseDraft } | null>(null);
  useEffect(() => {
    if (!canRefine || !generate || !spoken) return;
    let current = true;
    const ctx: VoiceContext = { today, meId: db.settings.meId ?? "", groupId: spoken.groupId, accounts: svc.accounts(db), categories: svc.categories(db), members };
    const work = needsAiFallback
      ? aiParseExpense(generate, text, ctx).then((ai) => {
          if (!ai) return spoken.draft;
          const placeholder = !spoken.draft.description || spoken.draft.description === "Expense";
          return {
            ...spoken.draft,
            amountPaise: ai.amountPaise,
            description: placeholder ? ai.description ?? spoken.draft.description : spoken.draft.description,
            accountId: spoken.draft.accountId ?? ai.accountId,
            categoryId: spoken.draft.categoryId ?? ai.categoryId,
            payerPersonId: spoken.draft.payerPersonId ?? ai.payerPersonId,
            date: spoken.draft.date ?? ai.date,
          };
        })
      : refineDraft(generate, spoken.draft, ctx);
    work.then((merged) => {
      if (current) setRefined({ text, draft: merged });
    });
    return () => {
      current = false;
    };
    // Re-run only when the sentence or readiness changes; the draft and its context are derived from it.
    // modelReady avoids re-firing on the fresh closure returned by modelGenerate each render.
  }, [text, canRefine, modelReady, needsAiFallback]);
  const heard = spoken ? { ...spoken, draft: refined && refined.text === text ? { ...refined.draft, rawText: spoken.draft.rawText } : spoken.draft } : null;
  const draft = heard?.draft ?? null;

  const category = svc.categories(db).find((cat) => cat.id === draft?.categoryId);
  const payer = members.find((m) => m.id === draft?.payerPersonId);
  const sharing = heard && heard.participants.length > 0 ? members.filter((m) => heard.participants.includes(m.id)) : members;
  const date = draft?.date ?? today;
  const dateLabel = date === today ? "Today" : parseIsoDate(date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const nameOf = (id: string) => db.people.find((p) => p.id === id)?.name ?? "Someone";
  const what = draft?.description && draft.description !== "Expense" ? draft.description : null;
  const ready = !listening && heard !== null;
  const complete = heard !== null && spokenIsComplete(heard);

  const start = () => {
    tick();
    setText("");
    setRefined(null);
    setError(null);
    void dictation.start();
  };
  // The made-up book for store screenshots stands in for the installed app, where the microphone is ready.
  const sample = useSampleMode();
  const toggle = () => (dictation.listening ? dictation.stop() : start());

  // Where the microphone can't be used (the preview, or a phone without its speech pack), the same screen can be
  // watched filling in from a sentence written out word by word.
  const playExample = () => {
    const friends = svc.people(db).filter((p) => !p.isMe).slice(0, 2).map((p) => p.name.trim().split(/\s+/)[0]);
    const words = (friends.length === 2 ? `I paid 1200 for dinner yesterday and this should be divided between ${friends[0]} and ${friends[1]}` : "I paid 250 for groceries today").split(" ");
    if (demoTimer.current) clearInterval(demoTimer.current);
    setText("");
    setRefined(null);
    setError(null);
    setDemo(true);
    let shown = 0;
    demoTimer.current = setInterval(() => {
      shown += 1;
      setText(words.slice(0, shown).join(" "));
      setLevel(0.35 + ((shown * 37) % 60) / 100);
      if (shown < words.length) return;
      if (demoTimer.current) clearInterval(demoTimer.current);
      demoTimer.current = null;
      setDemo(false);
      setLevel(0);
    }, 240);
  };

  const save = () => {
    if (!heard) return;
    try {
      const { expense } = actWith((current) => svc.createExpense(current, spokenToInput(current, heard, today)));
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
    if (!heard?.groupId || !draft) return;
    router.replace({
      pathname: "/expense/edit",
      params: {
        review: "voice", groupId: heard.groupId, amount: draft.amountPaise != null ? String(draft.amountPaise) : "", description: what ?? "",
        payer: draft.payerPersonId ?? "", date, splitType: "equal", included: heard.participants.join(","), categoryId: draft.categoryId ?? "", accountId: draft.accountId ?? "",
      },
    });
  };

  return (
    <ScrollView className="bg-background" contentContainerStyle={{ ...readable, flexGrow: 1, paddingTop: 12, paddingBottom: insets.bottom + 24 }}>
      <View className="gap-stack px-margin">
        <Kicker>{listening ? "Listening" : heard ? "You said" : "Say it the way you'd tell a friend"}</Kicker>
        <Text raw={!!text} accessibilityLiveRegion="polite" className={text ? "min-h-[56px] text-[22px] font-semibold leading-[28px] text-foreground" : "min-h-[56px] text-[17px] leading-[24px] text-muted-foreground"}>
          {text || '"I paid 1200 for dinner, divide it between Rohan and Priya"'}
        </Text>
      </View>

      <View className={heard ? "mx-margin mt-inset rounded-card border border-gold/40 bg-card px-inset pb-stack pt-item" : "mx-margin mt-inset rounded-card border border-border bg-card px-inset pb-stack pt-item"}>
        <View className="flex-row items-center justify-between pb-stack">
          <Text mono className={draft?.amountPaise ? "text-[34px] font-bold leading-[41px] text-foreground" : "text-[34px] font-bold leading-[41px] text-muted-foreground"}>
            {draft?.amountPaise ? money(draft.amountPaise) : money(0)}
          </Text>
          {heard ? <Pill label="AI draft" kind="gold" /> : null}
        </View>
        <Line label="What" value={what} />
        <Line label="Category" value={category ? `${category.emoji} ${category.name}` : null} />
        <Line label="Paid by" value={heard ? (payer && !payer.isMe ? payer.name : "You") : null} />
        <Line label="Split between">
          {heard && members.length > 1 ? (
            sharing.map((person) => (
              <View key={person.id} className="flex-row items-center gap-inline">
                <Avatar person={person} size={24} />
                <Text raw={!person.isMe} className="text-[15px] leading-[20px] text-foreground">{person.isMe ? "You" : person.name.trim().split(/\s+/)[0]}</Text>
              </View>
            ))
          ) : (
            <Text className={heard ? "flex-1 text-[17px] leading-[22px] text-foreground" : "flex-1 text-[17px] leading-[22px] text-muted-foreground"}>{heard ? "Just you" : "—"}</Text>
          )}
        </Line>
        <Line label="Group" value={heard && group ? `${group.emoji ? `${group.emoji} ` : ""}${group.name}` : null} />
        <Line label="Date" value={heard ? dateLabel : null} />
      </View>

      {heard && heard.unknown.length > 0 ? (
        <Text className="px-margin pt-item text-[15px] leading-[20px] text-destructive">
          {`${heard.unknown.join(", ")} ${heard.unknown.length === 1 ? "isn't" : "aren't"} in your book. Check the name, or add them to the group first.`}
        </Text>
      ) : null}
      {heard && heard.outside.length > 0 ? (
        <Text className="px-margin pt-item text-[15px] leading-[20px] text-destructive">
          {`${heard.outside.map(nameOf).join(", ")} ${heard.outside.length === 1 ? "isn't" : "aren't"} in ${group?.name ?? "this group"}, so the split leaves them out.`}
        </Text>
      ) : null}
      {error ? <Text className="px-margin pt-item text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
      {dictation.problem ? <Text className="px-margin pt-item text-[15px] leading-[20px] text-destructive">{DICTATION_MESSAGES[dictation.problem]}</Text> : null}
      {dictation.problem === "needs-language" ? (
        <View className="px-margin pt-stack">
          <Button variant="tinted" onPress={() => void dictation.getLanguage()}>Get the speech pack</Button>
        </View>
      ) : null}

      <View className="flex-1 justify-end pt-margin">
        {/* The listening sheet: a drawer on the bottom edge, with the level drawn in gold bars. */}
        <View className="items-center gap-inset rounded-t-hero border-x border-t border-border-strong bg-elevated px-margin pb-margin pt-margin">
          {ready ? (
            <View className="gap-item self-stretch">
              {complete ? (
                <SlideToConfirm label="Slide to add expense" onConfirm={save} />
              ) : (
                <Text className="text-center text-[15px] leading-[20px] text-muted-foreground">
                  {draft?.amountPaise ? "Fix the names on the next screen, then save." : "I didn't catch an amount. Add it on the next screen, or say it again."}
                </Text>
              )}
              <Button variant={complete ? "tinted" : "default"} className="min-h-[52px]" onPress={edit}>
                Edit details
              </Button>
              <Button variant="ghost" onPress={dictation.available ? start : playExample}>
                {dictation.available || sample ? "Speak again" : "Play the example again"}
              </Button>
            </View>
          ) : (
            <>
              <View accessible={false} className="h-[48px] flex-row items-center gap-[5px]">
                {BARS.map((shape, index) => (
                  <View key={index} className="w-[3px] rounded-full" style={{ height: 4 + Math.round(44 * shape * (listening ? Math.max(0.1, level) : 0)), backgroundColor: listening ? c.gold : c.borderStrong }} />
                ))}
              </View>
              {dictation.available ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={dictation.listening ? "Stop" : "Start speaking"}
                    accessibilityState={{ selected: dictation.listening }}
                    onPress={toggle}
                    className="h-[88px] w-[88px] rounded-full border-2 border-gold p-[4px] active:opacity-80"
                  >
                    <View className="flex-1 items-center justify-center rounded-full" style={{ backgroundColor: dictation.listening ? c.destructive : c.primary }}>
                      <Icon name={dictation.listening ? "stop.fill" : "mic.fill"} android={dictation.listening ? "stop" : "mic"} size={34} color={dictation.listening ? c.destructiveForeground : c.primaryForeground} />
                    </View>
                  </Pressable>
                  <Text className="text-center text-[15px] leading-[20px] text-muted-foreground">
                    {dictation.listening ? "Listening. Tap to finish, or just stop talking." : "Tap and say what you paid, what for, and who shares it."}
                  </Text>
                </>
              ) : (
                <View className="gap-item self-stretch">
                  <Text className="text-center text-[15px] leading-[20px] text-muted-foreground">Speaking works in the installed app. Here you can watch an example fill in.</Text>
                  <Button className="min-h-[52px]" disabled={demo} onPress={playExample}>
                    See an example
                  </Button>
                  <Button variant="tinted" className="min-h-[52px]" onPress={() => router.replace({ pathname: "/quick", params: groupId ? { groupId } : {} })}>
                    Type it instead
                  </Button>
                </View>
              )}
            </>
          )}
          <View className="rounded-full border border-border-strong px-item py-[6px]">
            <Text className="text-[9px] font-semibold uppercase leading-[12px] tracking-[0.16em] text-muted-foreground">Voice processed • Audio not stored</Text>
          </View>
        </View>
      </View>
    </ScrollView>
  );
}
