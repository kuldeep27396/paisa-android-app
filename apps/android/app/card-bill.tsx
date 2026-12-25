import { useState } from "react";
import { ScrollView, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Toggle } from "@/components/native";
import { Field, SectionTitle, Sheet, shortDate } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useCardOffers } from "@/lib/cards";
import { pdfReaderAvailable } from "@/lib/device/cardBill";
import { readable } from "@/lib/layout";
import {
  deleteBillReview,
  formatStatementSummary,
  liveBillReviews,
  saveBillReview,
  type CardBillReview,
} from "@/lib/paisa/cards/bill";
import { formatPaise, parseToPaise } from "@/lib/paisa/domain/money";
import * as svc from "@/lib/paisa/services";
import { act, actWith, useDb } from "@/lib/paisa/store";
import { nowIso, todayIso } from "@/lib/paisa/utils/date";
import { uuid } from "@/lib/paisa/utils/ids";
import { useSession } from "@/lib/session";
import { api, messageOf } from "@/services/api";

/**
 * Private credit card statement review screen (Tasks 21A & 21B).
 * Statement PDFs and passwords never leave the phone. Confirmed summaries stay local unless
 * the person explicitly enables private sync, and are excluded from backups by default.
 */
export default function CardBillScreen() {
  const db = useDb();
  const session = useSession();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const offers = useCardOffers();
  const ownedIds = db.settings.cardIds ?? [];
  const cards = offers.filter((c) => ownedIds.includes(c.id));
  const activeCards = cards.length ? cards : offers;
  const reviews = liveBillReviews(db);

  const [cardId, setCardId] = useState(activeCards[0]?.id ?? "");
  const [period, setPeriod] = useState(todayIso().slice(0, 7));
  const [totalDue, setTotalDue] = useState("");
  const [minDue, setMinDue] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [fees, setFees] = useState("");
  const [interest, setInterest] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [duplicateDraft, setDuplicateDraft] = useState<CardBillReview | null>(null);
  const syncOn = db.settings.cardBillSyncEnabled === true;

  const parseOptional = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    return parseToPaise(trimmed);
  };

  const buildDraft = (): CardBillReview => {
    const stamp = nowIso();
    return {
      id: uuid(),
      cardId: cardId || activeCards[0]?.id || "custom-card",
      period: period.trim(),
      currency: "INR",
      totalDueMinor: parseOptional(totalDue),
      minimumDueMinor: parseOptional(minDue),
      dueDate: dueDate.trim() || null,
      feesMinor: parseOptional(fees),
      interestMinor: parseOptional(interest),
      reviewedAt: stamp,
      updatedAt: stamp,
      deletedAt: null,
    };
  };

  const commitSave = async (draft: CardBillReview, replaceExisting: boolean) => {
    setError(null);
    const result = actWith((current) => saveBillReview(current, draft, { replaceExisting }));
    if (result.status === "duplicate") {
      setDuplicateDraft(draft);
      return;
    }
    setDuplicateDraft(null);
    setTotalDue("");
    setMinDue("");
    setDueDate("");
    setFees("");
    setInterest("");
    if (syncOn && session) {
      try {
        await api.saveCardBillReview(draft);
      } catch (e) {
        toast.show({ message: messageOf(e) });
        return;
      }
    }
    toast.show({ message: "Bill summary saved" });
  };

  const onSave = () => {
    try {
      const draft = buildDraft();
      void commitSave(draft, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the figures and try again.");
    }
  };

  const cardName = (id: string) => offers.find((c) => c.id === id)?.name ?? id;

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={{ ...readable, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}>
      <View className="mx-margin gap-stack rounded-card border border-border bg-card px-inset py-item">
        <Text className="text-[15px] font-semibold leading-[20px] text-foreground">Private on your phone</Text>
        <Text className="text-[13px] leading-[18px] text-muted-foreground">
          PDFs and passwords stay on this phone and are never uploaded or saved. Saved summaries exclude raw transactions, stay out of backups, and never change your expense totals or balances.
        </Text>
        {!pdfReaderAvailable ? (
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            Automatic PDF reading is not included in this build yet. You can record and review the key statement totals by hand below.
          </Text>
        ) : null}
      </View>

      <View className="gap-item px-margin">
        <SectionTitle>New bill summary</SectionTitle>
        <Field label="Card">
          <View className="flex-row flex-wrap gap-stack">
            {activeCards.slice(0, 6).map((card) => {
              const selected = cardId === card.id;
              return (
                <Pressable
                  key={card.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setCardId(card.id)}
                  className={selected
                    ? "min-h-[44px] justify-center rounded-control bg-primary px-item"
                    : "min-h-[44px] justify-center rounded-control border border-border bg-secondary px-item"}
                >
                  <Text raw className={selected ? "text-[14px] font-semibold text-primary-foreground" : "text-[14px] font-medium text-foreground"}>
                    {card.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Field>
        <Field label="Billing period (YYYY-MM)">
          <Input value={period} onChangeText={setPeriod} placeholder="2026-12" accessibilityLabel="Billing period" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Total due (₹)">
          <Input value={totalDue} onChangeText={setTotalDue} keyboardType="decimal-pad" inputMode="decimal" placeholder="12400" accessibilityLabel="Total due" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Minimum due (₹)">
          <Input value={minDue} onChangeText={setMinDue} keyboardType="decimal-pad" inputMode="decimal" placeholder="620" accessibilityLabel="Minimum due" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Due date (YYYY-MM-DD)">
          <Input value={dueDate} onChangeText={setDueDate} placeholder="2027-01-15" accessibilityLabel="Due date" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Fees (₹)">
          <Input value={fees} onChangeText={setFees} keyboardType="decimal-pad" inputMode="decimal" placeholder="0" accessibilityLabel="Fees" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Interest (₹)">
          <Input value={interest} onChangeText={setInterest} keyboardType="decimal-pad" inputMode="decimal" placeholder="0" accessibilityLabel="Interest" className="min-h-[52px] text-[17px]" />
        </Field>
        {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
        <Button className="min-h-[52px]" onPress={onSave}>
          Save summary to history
        </Button>
      </View>

      {session ? (
        <View className="mx-margin rounded-card border border-border bg-card px-inset py-item">
          <Toggle
            label="Private bill-summary sync"
            detail="Off by default. When on, only card name reference, period, due date, total, minimum, fees and interest sync privately to your account."
            value={syncOn}
            onChange={(next) => act((current) => svc.updateSettings(current, { cardBillSyncEnabled: next }))}
          />
        </View>
      ) : null}

      <View className="gap-stack px-margin">
        <SectionTitle>Saved bill history</SectionTitle>
        {reviews.length === 0 ? (
          <Text className="text-[15px] leading-[20px] text-muted-foreground">No saved bill reviews yet.</Text>
        ) : (
          reviews.map((review) => (
            <View key={review.id} className="gap-stack border-b-hairline border-border py-item">
              <View className="flex-row items-center justify-between gap-item">
                <View className="flex-1">
                  <Text raw className="text-[17px] font-semibold text-foreground">{cardName(review.cardId)}</Text>
                  <Text raw className="text-[13px] text-muted-foreground">
                    {`${review.period}${review.dueDate ? ` · Due ${shortDate(review.dueDate)}` : ""}`}
                  </Text>
                </View>
                {review.totalDueMinor !== null ? (
                  <Text mono raw className="text-[17px] font-semibold text-foreground">
                    {formatPaise(review.totalDueMinor)}
                  </Text>
                ) : null}
              </View>
              <Text raw className="text-[13px] leading-[18px] text-muted-foreground">{formatStatementSummary(review)}</Text>
              <Button
                variant="ghost"
                className="min-h-[44px] self-start"
                onPress={() => {
                  act((current) => deleteBillReview(current, review.id));
                  if (syncOn && session) void api.deleteCardBillReview(review.id).catch(() => {});
                  toast.show({ message: "Bill review removed" });
                }}
              >
                Delete
              </Button>
            </View>
          ))
        )}
      </View>

      <Sheet open={duplicateDraft !== null} onClose={() => setDuplicateDraft(null)} title="Replace saved summary?">
        <Text className="text-[15px] leading-[20px] text-muted-foreground">
          You already saved a summary for this card and billing period. Replace it with the new figures?
        </Text>
        <Button className="min-h-[52px]" onPress={() => duplicateDraft && void commitSave(duplicateDraft, true)}>
          Replace summary
        </Button>
        <Button variant="ghost" className="min-h-[44px]" onPress={() => setDuplicateDraft(null)}>
          Cancel
        </Button>
      </Sheet>
    </ScrollView>
  );
}
