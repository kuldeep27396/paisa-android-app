import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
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
import { clearVoiceDraftSession, consumeSavedVoiceDraftIndices, makeVoiceDraftKey } from "@/lib/paisa/voice/pendingEdit";
import { readSpokenMany, spokenIsComplete, spokenToInput, spokenTotalPaise, type Spoken } from "@/lib/paisa/voice/spoken";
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
 * Speak one or more expenses. Words appear as they are heard and the draft card(s) fill in live:
 * saying "I spent 100 on petrol and 250 on lunch split between Rohan and Priya" creates two reviewable
 * drafts. Nothing saves until the person slides to confirm or edits a card first.
 * Speech runs on the phone itself, so audio never leaves the phone.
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
  const [removedIndices, setRemovedIndices] = useState<number[]>([]);
  const demoTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const draftSessionRef = useRef(1);
  const multiCountRef = useRef(0);
  const removedRef = useRef<number[]>([]);
  removedRef.current = removedIndices;

  const resetDraftSession = () => {
    clearVoiceDraftSession(draftSessionRef.current);
    draftSessionRef.current += 1;
    setRemovedIndices([]);
  };

  const dictation = useDictation((heard) => {
    setText(heard);
    resetDraftSession();
    setError(null);
  });
  // The phone reports loudness from -2 (quiet) to 10.
  useSpeechRecognitionEvent("volumechange", (event) => setLevel(clamp((event.value + 2) / 12)));
  const listening = dictation.listening || demo;
  useEffect(() => () => {
    if (demoTimer.current) clearInterval(demoTimer.current);
    clearVoiceDraftSession(draftSessionRef.current);
  }, []);

  // Rules run synchronously and always win on amounts, people and group.
  const allSpoken = text.trim() ? readSpokenMany(db, text, today, groupId ?? null) : [];
  const isMulti = allSpoken.length > 1;
  multiCountRef.current = isMulti ? allSpoken.length : 0;

  useFocusEffect(
    useCallback(() => {
      const total = multiCountRef.current;
      if (total <= 1) return;
      const saved = consumeSavedVoiceDraftIndices(draftSessionRef.current, total);
      if (saved.length === 0) return;
      const merged = Array.from(new Set([...removedRef.current, ...saved]));
      setRemovedIndices(merged);
      if (merged.length >= total) router.back();
    }, []),
  );
  const spoken = allSpoken.length === 1 ? allSpoken[0] : null;
  const group = svc.activeGroups(db).find((g) => g.id === spoken?.groupId);
  const members = spoken?.groupId ? svc.groupMembers(db, spoken.groupId) : [];

  // Optional on-device model refines single-expense gaps after the person finishes speaking.
  const modelStatus = useModelStatus();
  const generate = modelGenerate(modelStatus);
  const modelReady = generate !== null;
  const canRefine = modelReady && !listening && spoken !== null && spoken.draft.amountPaise !== null && hasGaps(spoken.draft);
  const [refined, setRefined] = useState<{ text: string; draft: ExpenseDraft } | null>(null);
  useEffect(() => {
    if (!canRefine || !generate || !spoken) return;
    let current = true;
    const ctx: VoiceContext = { today, meId: db.settings.meId ?? "", groupId: spoken.groupId, accounts: svc.accounts(db), categories: svc.categories(db), members };
    refineDraft(generate, spoken.draft, ctx).then((merged) => {
      if (current) setRefined({ text, draft: merged });
    });
    return () => {
      current = false;
    };
  }, [text, canRefine, modelReady]);

  const heard = spoken ? { ...spoken, draft: refined && refined.text === text ? { ...refined.draft, rawText: spoken.draft.rawText } : spoken.draft } : null;
  const draft = heard?.draft ?? null;
  const visibleMulti = isMulti
    ? allSpoken.map((item, index) => ({ item, index })).filter(({ index }) => !removedIndices.includes(index))
    : [];
  const activeMultiItems = visibleMulti.map(({ item }) => item);

  const category = svc.categories(db).find((cat) => cat.id === draft?.categoryId);
  const payer = members.find((m) => m.id === draft?.payerPersonId);
  const sharing = heard && heard.participants.length > 0 ? members.filter((m) => heard.participants.includes(m.id)) : members;
  const date = draft?.date ?? today;
  const formatDateLabel = (iso: string) =>
    iso === today ? "Today" : parseIsoDate(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const dateLabel = formatDateLabel(date);
  const nameOf = (id: string) => db.people.find((p) => p.id === id)?.name ?? "Someone";
  const whatOf = (item: Spoken) => (item.draft.description && item.draft.description !== "Expense" ? item.draft.description : null);
  const what = heard ? whatOf(heard) : null;
  const ready = !listening && (heard !== null || activeMultiItems.length > 0);
  const complete = isMulti
    ? activeMultiItems.length > 0 && activeMultiItems.every((item) => spokenIsComplete(item))
    : heard !== null && spokenIsComplete(heard);

  const start = () => {
    tick();
    setText("");
    resetDraftSession();
    setRefined(null);
    setError(null);
    void dictation.start();
  };
  const sample = useSampleMode();
  const toggle = () => (dictation.listening ? dictation.stop() : start());

  const playExample = () => {
    const friends = svc.people(db).filter((p) => !p.isMe).slice(0, 2).map((p) => p.name.trim().split(/\s+/)[0]);
    const words = (friends.length === 2 ? `I spent 100 on petrol and 250 on lunch, divide it between ${friends[0]} and ${friends[1]}` : "I paid 250 for groceries today").split(" ");
    if (demoTimer.current) clearInterval(demoTimer.current);
    setText("");
    resetDraftSession();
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

  const openEdit = (item: Spoken, index?: number) => {
    if (!item.groupId) return;
    const d = item.draft;
    const params = {
      review: "voice" as const,
      groupId: item.groupId,
      amount: d.amountPaise != null ? String(d.amountPaise) : "",
      description: whatOf(item) ?? "",
      payer: d.payerPersonId ?? "",
      date: d.date ?? today,
      splitType: "equal" as const,
      included: item.participants.join(","),
      categoryId: d.categoryId ?? "",
      accountId: d.accountId ?? "",
    };
    if (isMulti && index !== undefined) {
      // Keep sibling drafts alive on the stack; saving removes only this card when returning.
      router.push({ pathname: "/expense/edit", params: { ...params, voiceDraftKey: makeVoiceDraftKey(draftSessionRef.current, index) } });
      return;
    }
    router.replace({ pathname: "/expense/edit", params });
  };

  const save = () => {
    if (isMulti) {
      if (activeMultiItems.length === 0) return;
      try {
        const { result: created } = actWith((current) => {
          let nextDb = current;
          const ids: string[] = [];
          for (const item of activeMultiItems) {
            const out = svc.createExpense(nextDb, spokenToInput(nextDb, item, today));
            nextDb = out.db;
            ids.push(out.expense.id);
          }
          return { db: nextDb, result: ids };
        });
        const total = spokenTotalPaise(activeMultiItems);
        success();
        toast.show({
          message: `${created.length} expenses saved, ${money(total)}`,
          action: {
            label: "Undo",
            onPress: () =>
              act((current) => {
                let nextDb = current;
                for (const id of created) nextDb = svc.deleteExpense(nextDb, id);
                return nextDb;
              }),
          },
        });
        router.back();
      } catch (e) {
        setError(e instanceof Error ? e.message : "That could not be saved");
      }
      return;
    }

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

  const renderMultiCards = () => {
    const total = spokenTotalPaise(activeMultiItems);
    return (
      <View className="mx-margin mt-inset gap-item">
        <View className="flex-row items-center justify-between">
          <Text mono className="text-[28px] font-bold leading-[34px] text-foreground">{money(total)}</Text>
          <Pill label={activeMultiItems.length === 1 ? "1 draft" : `${activeMultiItems.length} drafts`} kind="gold" />
        </View>
        {visibleMulti.map(({ item, index }) => {
          const itemGroup = svc.activeGroups(db).find((g) => g.id === item.groupId);
          const itemMembers = item.groupId ? svc.groupMembers(db, item.groupId) : [];
          const itemCategory = svc.categories(db).find((cat) => cat.id === item.draft.categoryId);
          const itemSharing = item.participants.length > 0 ? itemMembers.filter((m) => item.participants.includes(m.id)) : itemMembers;
          const itemLabel = whatOf(item) ?? itemCategory?.name ?? "Expense";
          const splitText = itemMembers.length > 1
            ? itemSharing.map((m) => (m.isMe ? "You" : m.name.trim().split(/\s+/)[0])).join(", ")
            : "Just you";
          const hasIssue = !spokenIsComplete(item);
          return (
            <View
              key={`${index}-${item.draft.rawText}`}
              className={hasIssue ? "gap-stack rounded-card border border-destructive/50 bg-card px-inset py-item" : "gap-stack rounded-card border border-gold/40 bg-card px-inset py-item"}
            >
              <View className="flex-row items-start justify-between gap-item">
                <View className="flex-1">
                  <Text raw className="text-[17px] font-semibold leading-[22px] text-foreground">{itemLabel}</Text>
                  <Text raw className="text-[13px] leading-[18px] text-muted-foreground">
                    {`${itemCategory ? `${itemCategory.emoji} ${itemCategory.name} · ` : ""}${itemGroup ? itemGroup.name : "No group"} · ${formatDateLabel(item.draft.date ?? today)}`}
                  </Text>
                  <Text raw className="text-[13px] leading-[18px] text-muted-foreground">{splitText}</Text>
                </View>
                <Text mono raw className="text-[20px] font-bold text-foreground">
                  {item.draft.amountPaise ? money(item.draft.amountPaise) : "—"}
                </Text>
              </View>
              {item.unknown.length > 0 ? (
                <Text className="text-[13px] leading-[18px] text-destructive">
                  {`${item.unknown.join(", ")} ${item.unknown.length === 1 ? "isn't" : "aren't"} in your book.`}
                </Text>
              ) : null}
              <View className="flex-row items-center gap-stack">
                <Button variant="tinted" className="min-h-[44px] flex-1" onPress={() => openEdit(item, index)}>
                  Edit details
                </Button>
                <Button variant="ghost" className="min-h-[44px]" onPress={() => setRemovedIndices((prev) => [...prev, index])}>
                  Remove
                </Button>
              </View>
            </View>
          );
        })}
      </View>
    );
  };

  return (
    <ScrollView className="bg-background" contentContainerStyle={{ ...readable, flexGrow: 1, paddingTop: 12, paddingBottom: insets.bottom + 24 }}>
      <View className="gap-stack px-margin">
        <Kicker>{listening ? "Listening" : heard || isMulti ? "You said" : "Say it the way you'd tell a friend"}</Kicker>
        <Text raw={!!text} accessibilityLiveRegion="polite" className={text ? "min-h-[56px] text-[22px] font-semibold leading-[28px] text-foreground" : "min-h-[56px] text-[17px] leading-[24px] text-muted-foreground"}>
          {text || '"I spent 100 on petrol and 250 on lunch, divide it between Rohan and Priya"'}
        </Text>
      </View>

      {isMulti ? (
        renderMultiCards()
      ) : (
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
      )}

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
        <View className="items-center gap-inset rounded-t-hero border-x border-t border-border-strong bg-elevated px-margin pb-margin pt-margin">
          {ready ? (
            <View className="gap-item self-stretch">
              {complete ? (
                <SlideToConfirm
                  label={isMulti && activeMultiItems.length > 1 ? `Slide to add ${activeMultiItems.length} expenses` : "Slide to add expense"}
                  onConfirm={save}
                />
              ) : (
                <Text className="text-center text-[15px] leading-[20px] text-muted-foreground">
                  {isMulti
                    ? "Fix or remove any incomplete draft above before saving all."
                    : draft?.amountPaise
                      ? "Fix the names on the next screen, then save."
                      : "I didn't catch an amount. Add it on the next screen, or say it again."}
                </Text>
              )}
              {!isMulti && heard ? (
                <Button variant={complete ? "tinted" : "default"} className="min-h-[52px]" onPress={() => openEdit(heard)}>
                  Edit details
                </Button>
              ) : null}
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
                    {dictation.listening ? "Listening. Tap to finish, or just stop talking." : "Tap and say one or more expenses, what for, and who shares them."}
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
