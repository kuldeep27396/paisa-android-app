import { router } from "expo-router";
import { useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Linking, Platform, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chip, Icon, useMoney } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { modelGenerate, useModelStatus } from "@/lib/device/model";
import { DICTATION_MESSAGES, useDictation } from "@/lib/device/useDictation";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { phraseFacts } from "@/lib/paisa/ai/guard";
import { answerQuestion, CHAT_EXAMPLES, voiceContext } from "@/lib/paisa/chat/chat";
import type { ExpenseDraft } from "@/lib/paisa/domain/types";
import * as svc from "@/lib/paisa/services";
import { act, actWith, getDb, useDb } from "@/lib/paisa/store";
import { todayIso } from "@/lib/paisa/utils/date";
import { draftToInput } from "@/lib/paisa/voice/saveDraft";
import { useThemeColors } from "@/lib/theme";

interface Message {
  id: number;
  from: "me" | "paisa";
  text: string;
  draft?: ExpenseDraft;
  saved?: boolean;
}

export default function Ask() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const c = useThemeColors();
  const money = useMoney();
  const toast = useToast();
  const generate = modelGenerate(useModelStatus());
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const nextId = useRef(1);
  const list = useRef<FlatList<Message>>(null);
  const dictation = useDictation((heard) => setText(heard));

  const ask = (question: string) => {
    const asked = question.trim();
    if (!asked) return;
    const reply = answerQuestion(getDb(), asked, todayIso());
    const replyId = nextId.current + 1;
    setMessages((current) => [
      ...current,
      { id: nextId.current, from: "me", text: asked },
      { id: replyId, from: "paisa", text: reply.text, draft: reply.draft?.amountPaise != null ? reply.draft : undefined },
    ]);
    nextId.current += 2;
    setText("");
    requestAnimationFrame(() => list.current?.scrollToEnd({ animated: true }));
    // The answer above is already on screen. A reworded one replaces it only if every number in it is the app's own.
    if (generate && reply.facts.length > 0) {
      phraseFacts(generate, { facts: reply.facts, plain: reply.text, maxWords: 60, question: asked }).then((phrased) => {
        if (phrased.aiPhrased) setMessages((current) => current.map((m) => (m.id === replyId ? { ...m, text: phrased.text } : m)));
      });
    }
  };

  const save = (message: Message) => {
    if (!message.draft) return;
    try {
      const ctx = voiceContext(getDb(), todayIso());
      const accountId = message.draft.accountId ?? ctx.accounts.find((a) => a.isDefault)?.id ?? null;
      const { expense } = actWith((current) => svc.createExpense(current, { ...draftToInput({ ...message.draft!, accountId }, ctx), createdBy: "chat" }));
      success();
      setMessages((current) => current.map((m) => (m.id === message.id ? { ...m, saved: true } : m)));
      toast.show({
        message: `${expense.description} saved, ${money(expense.amountPaise)}`,
        action: {
          label: "Undo",
          onPress: () => {
            act((current) => svc.deleteExpense(current, expense.id));
            setMessages((current) => current.map((m) => (m.id === message.id ? { ...m, saved: false } : m)));
          },
        },
      });
    } catch (e) {
      toast.show({ message: e instanceof Error ? e.message : "That could not be saved" });
    }
  };

  const edit = (draft: ExpenseDraft) => {
    const ctx = voiceContext(db, todayIso());
    if (!ctx.groupId) return;
    router.push({
      pathname: "/expense/edit",
      params: {
        groupId: ctx.groupId,
        amount: draft.amountPaise != null ? String(draft.amountPaise) : "",
        description: draft.description && draft.description !== "Expense" ? draft.description : "",
        accountId: draft.accountId ?? "",
        categoryId: draft.categoryId ?? "",
        payer: draft.payerPersonId ?? "",
        date: draft.date ?? ctx.today,
      },
    });
  };

  const categoryOf = (draft: ExpenseDraft) => svc.categories(db).find((cat) => cat.id === draft.categoryId);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={Platform.OS === "ios" ? 96 : 0} className="bg-background">
      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(message) => String(message.id)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ ...readable, flexGrow: 1, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16, gap: 12 }}
        ListEmptyComponent={
          <View className="gap-item">
            <Text className="text-[22px] font-bold leading-[28px] text-foreground">Ask about your spending</Text>
            <Text className="text-[15px] leading-[20px] text-muted-foreground">Answers come from what you've logged on this phone.</Text>
            <View className="flex-row flex-wrap gap-stack">
              {CHAT_EXAMPLES.map((example) => (
                <Chip key={example} label={example} onPress={() => ask(example)} />
              ))}
            </View>
          </View>
        }
        renderItem={({ item }) =>
          item.from === "me" ? (
            <View className="max-w-[86%] self-end rounded-card bg-secondary px-inset py-item">
              <Text className="text-[17px] leading-[22px] text-foreground">{item.text}</Text>
            </View>
          ) : (
            <View className="gap-item self-stretch">
              <Text className="text-[17px] leading-[24px] text-foreground">{item.text}</Text>
              {item.draft ? (
                <View className="gap-item rounded-card bg-card p-inset">
                  <View>
                    <Text className="text-[28px] font-bold leading-[34px] tracking-tight text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
                      {money(item.draft.amountPaise ?? 0)}
                    </Text>
                    <Text className="text-[17px] leading-[22px] text-foreground">{item.draft.description}</Text>
                    {categoryOf(item.draft) && categoryOf(item.draft)?.name !== item.draft.description ? (
                      <Text className="text-[15px] leading-[20px] text-muted-foreground">
                        {categoryOf(item.draft)?.emoji} {categoryOf(item.draft)?.name}
                      </Text>
                    ) : null}
                  </View>
                  {item.saved ? (
                    <Text className="text-[15px] font-semibold leading-[20px] text-primary">Saved</Text>
                  ) : (
                    <View className="flex-row gap-stack">
                      <Button onPress={() => save(item)} className="min-h-[48px] flex-1">
                        Save
                      </Button>
                      <Button variant="tinted" onPress={() => edit(item.draft!)} className="min-h-[48px] flex-1">
                        Edit
                      </Button>
                    </View>
                  )}
                </View>
              ) : null}
            </View>
          )
        }
      />

      <View style={{ paddingBottom: insets.bottom + 8 }} className="gap-stack px-inset pt-stack">
        {dictation.problem ? (
          <View className="flex-row items-center gap-item">
            <Text className="flex-1 text-[13px] leading-[18px] text-muted-foreground">{DICTATION_MESSAGES[dictation.problem]}</Text>
            {dictation.problem === "denied" ? (
              <Pressable accessibilityRole="button" onPress={() => Linking.openSettings()} className="min-h-[44px] justify-center active:opacity-60">
                <Text className="text-[15px] font-semibold text-primary">Open settings</Text>
              </Pressable>
            ) : dictation.problem === "needs-language" ? (
              <Pressable accessibilityRole="button" onPress={dictation.getLanguage} className="min-h-[44px] justify-center active:opacity-60">
                <Text className="text-[15px] font-semibold text-primary">Get it</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <View className="flex-row items-end gap-stack">
          {dictation.available ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={dictation.listening ? "Stop listening" : "Speak your question"}
              onPress={dictation.listening ? dictation.stop : dictation.start}
              className={dictation.listening ? "min-h-[48px] min-w-[48px] items-center justify-center rounded-full bg-destructive active:opacity-80" : "min-h-[48px] min-w-[48px] items-center justify-center rounded-full bg-secondary active:bg-border"}
            >
              <Icon name={dictation.listening ? "stop.fill" : "mic.fill"} android={dictation.listening ? "stop" : "mic"} size={22} color={dictation.listening ? c.destructiveForeground : c.foreground} />
            </Pressable>
          ) : null}
          <TextInput
            value={text}
            onChangeText={setText}
            onSubmitEditing={() => ask(text)}
            placeholder={dictation.listening ? "Listening…" : "Ask, or start with \"add\""}
            placeholderTextColor={c.mutedForeground}
            accessibilityLabel="Your question"
            returnKeyType="send"
            submitBehavior="submit"
            className="min-h-[48px] flex-1 rounded-control bg-input px-inset py-item text-[17px] text-foreground"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ask"
            disabled={!text.trim()}
            onPress={() => ask(text)}
            className={text.trim() ? "min-h-[48px] min-w-[48px] items-center justify-center rounded-full bg-primary active:opacity-80" : "min-h-[48px] min-w-[48px] items-center justify-center rounded-full bg-primary opacity-40"}
          >
            <Icon name="arrow.up" android="arrow_upward" size={22} color={c.primaryForeground} />
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
