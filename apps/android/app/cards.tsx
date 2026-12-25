import { router } from "expo-router";
import { useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CardSavings } from "@/components/paisa/CardSavings";
import { Field, Icon, SectionTitle, Sheet } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast, useToastClearance } from "@/components/ui/Toast";
import { useCardOffers, useListedCards } from "@/lib/cards";
import { success, tick } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { SPEND_KIND_LABEL, type CardOffer } from "@/lib/paisa/cards/catalog";
import { cardFromForm, EMPTY_CARD_FORM, formFromCard, RATE_KINDS, removeOwnCard, saveOwnCard, type CardForm } from "@/lib/paisa/cards/custom";
import { suggestionForCard } from "@/lib/paisa/cards/suggestions";
import * as svc from "@/lib/paisa/services";
import { useSession } from "@/lib/session";
import { act, useDb } from "@/lib/paisa/store";
import { api, USE_MOCK_API } from "@/services/api";
import { todayIso } from "@/lib/paisa/utils/date";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

/**
 * Which credit cards the person has. Only a card's name and reward rates are kept: there is nowhere here to type a
 * card number. They can add a card that is not listed and correct the rates of one that is.
 */
export default function Cards() {
  const db = useDb();
  const session = useSession();
  const insets = useSafeAreaInsets();
  const c = useThemeColors();
  const toast = useToast();
  useToastClearance(76);
  const listed = useListedCards();
  const offers = useCardOffers();
  const owned = db.settings.cardIds ?? [];
  const own = db.settings.ownCards ?? [];
  // null: closed. "new": adding. Otherwise the id of the card being changed.
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<CardForm>(EMPTY_CARD_FORM);
  const [error, setError] = useState<string | null>(null);
  // Kept apart from `editing` so the sheet's title does not change while it slides away.
  const [adding, setAdding] = useState(false);

  const isOwn = (id: string) => own.some((card) => card.id === id);
  const isListed = (id: string) => listed.some((card) => card.id === id);

  const toggle = (id: string) => {
    tick();
    act((current) => {
      const mine = current.settings.cardIds ?? [];
      return svc.updateSettings(current, { cardIds: mine.includes(id) ? mine.filter((card) => card !== id) : [...mine, id] });
    });
  };

  const open = (card: CardOffer | null) => {
    setForm(card ? formFromCard(card) : EMPTY_CARD_FORM);
    setError(null);
    setAdding(!card);
    setEditing(card ? card.id : "new");
  };

  const save = () => {
    if (!editing) return;
    try {
      const card = cardFromForm(form, editing === "new" ? `own-${Date.now().toString(36)}` : editing);
      const suggestion = suggestionForCard(card, listed.map((c) => c.id), db.settings.cardSuggestionsSent ?? []);
      act((current) => svc.updateSettings(current, saveOwnCard(current.settings, card)));
      if (suggestion && session && !USE_MOCK_API) {
        api.suggestCardOffer(suggestion).then(
          () => act((current) => svc.updateSettings(current, { cardSuggestionsSent: [...(current.settings.cardSuggestionsSent ?? []), card.id] })),
          () => {},
        );
      }
      success();
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  const remove = (id: string) => {
    const before = { cardIds: db.settings.cardIds ?? [], ownCards: db.settings.ownCards ?? [] };
    act((current) => svc.updateSettings(current, removeOwnCard(current.settings, id, listed)));
    setEditing(null);
    toast.show({
      message: isListed(id) ? "Back to the listed rates" : "Card removed",
      action: { label: "Undo", onPress: () => act((current) => svc.updateSettings(current, before)) },
    });
  };

  const setRate = (kind: (typeof RATE_KINDS)[number], value: string) => setForm((current) => ({ ...current, rates: { ...current.rates, [kind]: value } }));

  const header = (
    <View>
      <View className="mx-margin flex-row items-start gap-item rounded-card border border-border bg-card px-inset py-item">
        <Icon name="lock" android="lock" size={20} />
        <Text className="flex-1 text-[15px] leading-[20px] text-foreground">Tick the cards you have. Paisa only needs to know which ones: it never asks for a card number, an expiry date or a PIN.</Text>
      </View>
      <View className="mx-margin mt-item">
        <Button variant="tinted" className="min-h-[48px]" onPress={() => router.push("/card-bill")}>
          Review a bill
        </Button>
      </View>
      <SectionTitle>Your cards</SectionTitle>
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <View className="flex-1 bg-background">
        <FlatList
          data={offers}
          keyExtractor={(card) => card.id}
          renderItem={({ item: card, index }) => {
            const mine = owned.includes(card.id);
            const detail = isOwn(card.id) ? (isListed(card.id) ? "Your rates" : "Added by you") : card.where;
            return (
              <View className="flex-row items-stretch pl-margin pr-stack">
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: mine }}
                  aria-checked={mine}
                  accessibilityLabel={`${card.name}, ${card.bank}`}
                  onPress={() => toggle(card.id)}
                  className={cn("min-h-[60px] flex-1 flex-row items-center gap-item py-stack active:opacity-60", index < offers.length - 1 && "border-b-hairline border-border")}
                >
                  <Icon name={mine ? "checkmark.circle.fill" : "circle"} android={mine ? "check_circle" : "radio_button_unchecked"} size={24} color={mine ? c.foreground : c.meta} />
                  <View className="flex-1">
                    <Text raw className="text-[17px] leading-[22px] text-foreground">{card.name}</Text>
                    <Text raw className="text-[13px] leading-[18px] text-muted-foreground">{card.bank}</Text>
                    <Text raw={!isOwn(card.id)} className="text-[13px] leading-[18px] text-muted-foreground">{detail}</Text>
                  </View>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${card.name}`} onPress={() => open(card)} className="min-h-[44px] min-w-[52px] items-center justify-center active:opacity-60">
                  <Icon name="pencil" android="edit" size={20} color={c.meta} />
                </Pressable>
              </View>
            );
          }}
          ListHeaderComponent={header}
          ListFooterComponent={<CardSavings month={`${todayIso().slice(0, 7)}-01`} />}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ ...readable, paddingTop: 12, paddingBottom: 32 }}
        />
        <View className="border-t-hairline border-border bg-background px-margin pt-item" style={{ paddingBottom: insets.bottom + 12 }}>
          <Button className="min-h-[52px]" onPress={() => open(null)}>
            Add a card that is not listed
          </Button>
        </View>
      </View>

      <Sheet open={editing !== null} onClose={() => setEditing(null)} title={adding ? "Add a card" : "Edit card"}>
        <Text className="text-[15px] leading-[20px] text-muted-foreground">Type the name and the reward rates from your bank's page. There is no card number to enter.</Text>
        <Field label="Card name" error={error}>
          <Input value={form.name} onChangeText={(name) => setForm((current) => ({ ...current, name }))} placeholder="Regalia Gold" autoCapitalize="words" autoFocus={editing === "new"} accessibilityLabel="Card name" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Bank">
          <Input value={form.bank} onChangeText={(bank) => setForm((current) => ({ ...current, bank }))} placeholder="HDFC Bank" autoCapitalize="words" accessibilityLabel="Bank" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Percent back on most spending">
          <Input value={form.base} onChangeText={(base) => setForm((current) => ({ ...current, base }))} placeholder="1" keyboardType="decimal-pad" inputMode="decimal" accessibilityLabel="Percent back on most spending" className="min-h-[52px] text-[17px]" />
        </Field>
        <View className="gap-stack">
          <Text className="text-[10px] font-semibold uppercase leading-[14px] tracking-[0.16em] text-muted-foreground">Higher or lower rates, where the card has them</Text>
          {RATE_KINDS.map((kind) => (
            <View key={kind} className="flex-row items-center gap-item">
              <Text className="flex-1 text-[17px] leading-[22px] text-foreground">{SPEND_KIND_LABEL[kind]}</Text>
              <Input
                value={form.rates[kind] ?? ""}
                onChangeText={(value) => setRate(kind, value)}
                placeholder={form.base.trim() || "0"}
                keyboardType="decimal-pad"
                inputMode="decimal"
                accessibilityLabel={`Percent back on ${SPEND_KIND_LABEL[kind]}`}
                className="min-h-[48px] w-[96px] text-right text-[17px]"
              />
              <Text className="w-[16px] text-[17px] text-muted-foreground">%</Text>
            </View>
          ))}
        </View>
        <Button className="min-h-[52px]" onPress={save}>
          Save card
        </Button>
        {editing && editing !== "new" && isOwn(editing) ? (
          <Pressable accessibilityRole="button" onPress={() => remove(editing)} className="min-h-[44px] items-center justify-center rounded-control active:bg-secondary">
            <Text className={cn("font-semibold", isListed(editing) ? "text-foreground" : "text-destructive")}>{isListed(editing) ? "Use the listed rates again" : "Remove this card"}</Text>
          </Pressable>
        ) : null}
      </Sheet>
    </KeyboardAvoidingView>
  );
}
