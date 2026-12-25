import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Toggle } from "@/components/native";
import { Field, SectionTitle, Sheet, shortDate } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useCardOffers } from "@/lib/cards";
import {
  discardTempStatementPdf,
  pdfReaderAvailable,
  pickStatementPdf,
  readStatementPdfLocally,
  type PdfFailureReason,
} from "@/lib/device/cardBill";
import { modelGenerate, useModelStatus } from "@/lib/device/model";
import { readable } from "@/lib/layout";
import {
  CARD_BILL_SYNC_UI_ENABLED,
  deleteBillReview,
  formatStatementSummary,
  liveBillReviews,
  parseStatementPages,
  saveBillReview,
  summarizeStatementFacts,
  type CardBillReview,
  type ParsedStatementDraft,
} from "@/lib/paisa/cards/bill";
import { formatPaise, parseToPaise } from "@/lib/paisa/domain/money";
import * as svc from "@/lib/paisa/services";
import { act, actWith, useDb } from "@/lib/paisa/store";
import { nowIso, todayIso } from "@/lib/paisa/utils/date";
import { uuid } from "@/lib/paisa/utils/ids";
import { useSession } from "@/lib/session";
import { api, messageOf } from "@/services/api";

function minorToInput(minor: number | null): string {
  if (minor === null) return "";
  const whole = Math.floor(minor / 100);
  const frac = minor % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, "0")}`;
}

function pdfErrorMessage(reason: PdfFailureReason): string {
  switch (reason) {
    case "unavailable":
      return "Automatic PDF reading is not available on this device or build. Enter the totals manually below.";
    case "wrong-password":
      return "That password did not open the PDF. Check it and try again.";
    case "password-required":
      return "This statement PDF is locked. Enter its password to read it on your phone.";
    case "too-large":
      return "This PDF is larger than 20 MB. Enter the summary totals manually below.";
    case "no-text":
      return "This PDF looks scanned or image-only. Enter the summary totals manually below.";
    case "corrupt":
      return "This PDF could not be read. Enter the summary totals manually below.";
    default:
      return "Could not read that PDF on this phone. Enter the summary totals manually below.";
  }
}

const CONFLICT_LABEL: Record<string, string> = {
  totalDue: "Total due",
  minimumDue: "Minimum due",
  dueDate: "Due date",
  fees: "Fees",
  interest: "Interest",
};

/**
 * Private credit card statement review screen.
 * Statement PDFs and passwords never leave the phone. Confirmed summaries hold only structured
 * fields, stay out of backups, and remain local-only until bill-summary sync passes full queue &
 * multi-device verification (`CARD_BILL_SYNC_UI_ENABLED`).
 */
export default function CardBillScreen() {
  const db = useDb();
  const session = useSession();
  const modelStatus = useModelStatus();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const offers = useCardOffers();
  const ownedIds = db.settings.cardIds ?? [];
  const cards = offers.filter((c) => ownedIds.includes(c.id));
  const activeCards = cards.length ? cards : offers;
  const reviews = liveBillReviews(db);

  const ownerKey = `${session?.user.id ?? "local"}:${db.settings.meId ?? ""}`;
  const ownerRef = useRef(ownerKey);
  const pickedUriRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const [cardId, setCardId] = useState(activeCards[0]?.id ?? "");
  const [period, setPeriod] = useState(todayIso().slice(0, 7));
  const [totalDue, setTotalDue] = useState("");
  const [minDue, setMinDue] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [fees, setFees] = useState("");
  const [interest, setInterest] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [duplicateDraft, setDuplicateDraft] = useState<CardBillReview | null>(null);

  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const [passwordSheetOpen, setPasswordSheetOpen] = useState(false);
  const [pdfPassword, setPdfPassword] = useState("");
  const [pdfPasswordError, setPdfPasswordError] = useState<string | null>(null);
  const [extractedMeta, setExtractedMeta] = useState<ParsedStatementDraft | null>(null);
  const [extractedSummary, setExtractedSummary] = useState<{ text: string; aiPhrased: boolean } | null>(null);

  const syncOn = CARD_BILL_SYNC_UI_ENABLED && db.settings.cardBillSyncEnabled === true;

  const clearTempPdf = async () => {
    const uri = pickedUriRef.current;
    pickedUriRef.current = null;
    if (uri) await discardTempStatementPdf(uri);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void clearTempPdf();
    };
  }, []);

  // Owner or book switch invalidates any in-flight PDF read, password prompt and temp cache copy.
  useEffect(() => {
    if (ownerRef.current === ownerKey) return;
    ownerRef.current = ownerKey;
    void clearTempPdf();
    setPasswordSheetOpen(false);
    setPdfPassword("");
    setPdfPasswordError(null);
    setPdfNotice(null);
    setExtractedMeta(null);
    setExtractedSummary(null);
    setDuplicateDraft(null);
    setError(null);
  }, [ownerKey]);

  const applyExtractedPages = async (pages: string[], capturedOwner: string) => {
    const parsed = parseStatementPages(pages);
    if (!mountedRef.current || ownerRef.current !== capturedOwner) return;
    if (parsed.period) setPeriod(parsed.period);
    setTotalDue(minorToInput(parsed.totalDueMinor));
    setMinDue(minorToInput(parsed.minimumDueMinor));
    setDueDate(parsed.dueDate ?? "");
    setFees(minorToInput(parsed.feesMinor));
    setInterest(minorToInput(parsed.interestMinor));
    setExtractedMeta(parsed);
    setError(null);
    setPdfNotice(
      parsed.incomplete
        ? "Some statement totals were missing. Check the statement and fill any gaps before saving."
        : "Figures extracted on your phone. Check every field below before saving.",
    );

    const previewReview = {
      period: parsed.period ?? todayIso().slice(0, 7),
      currency: parsed.currency,
      totalDueMinor: parsed.totalDueMinor,
      minimumDueMinor: parsed.minimumDueMinor,
      dueDate: parsed.dueDate,
      feesMinor: parsed.feesMinor,
      interestMinor: parsed.interestMinor,
    };
    const phrased = await summarizeStatementFacts(modelGenerate(modelStatus), previewReview);
    if (mountedRef.current && ownerRef.current === capturedOwner) {
      setExtractedSummary(phrased);
    }
  };

  const runExtraction = async (uri: string, password: string | null, capturedOwner: string) => {
    setPdfBusy(true);
    setPdfPasswordError(null);
    const result = await readStatementPdfLocally(uri, password);
    if (!mountedRef.current || ownerRef.current !== capturedOwner) {
      await discardTempStatementPdf(uri);
      return;
    }
    setPdfBusy(false);

    if (result.ok) {
      setPasswordSheetOpen(false);
      setPdfPassword("");
      setPdfPasswordError(null);
      await clearTempPdf();
      await applyExtractedPages(result.pages, capturedOwner);
      return;
    }

    if (result.reason === "password-required" || result.reason === "wrong-password") {
      setPdfPassword("");
      setPdfPasswordError(result.reason === "wrong-password" ? pdfErrorMessage("wrong-password") : null);
      setPasswordSheetOpen(true);
      return;
    }

    setPasswordSheetOpen(false);
    setPdfPassword("");
    await clearTempPdf();
    setPdfNotice(pdfErrorMessage(result.reason));
  };

  const onChoosePdf = async () => {
    const capturedOwner = ownerRef.current;
    setError(null);
    setPdfNotice(null);
    setExtractedMeta(null);
    setExtractedSummary(null);
    await clearTempPdf();

    const picked = await pickStatementPdf();
    if (!mountedRef.current || ownerRef.current !== capturedOwner) {
      if (picked.ok) await discardTempStatementPdf(picked.uri);
      return;
    }
    if (!picked.ok) {
      if (picked.reason !== "cancelled") setPdfNotice(pdfErrorMessage(picked.reason));
      return;
    }
    pickedUriRef.current = picked.uri;
    await runExtraction(picked.uri, null, capturedOwner);
  };

  const onSubmitPassword = () => {
    const uri = pickedUriRef.current;
    if (!uri || !pdfPassword) return;
    const submitted = pdfPassword;
    setPdfPassword("");
    void runExtraction(uri, submitted, ownerRef.current);
  };

  const onCancelPassword = () => {
    setPasswordSheetOpen(false);
    setPdfPassword("");
    setPdfPasswordError(null);
    void clearTempPdf();
  };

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
    setExtractedMeta(null);
    setExtractedSummary(null);
    setPdfNotice(null);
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
  const pageHint = (field: keyof ParsedStatementDraft["sourceHints"]) => {
    const page = extractedMeta?.sourceHints[field];
    return page ? `Page ${page}` : null;
  };

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={{ ...readable, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}>
      <View className="mx-margin gap-stack rounded-card border border-border bg-card px-inset py-item">
        <Text className="text-[15px] font-semibold leading-[20px] text-foreground">Private on your phone</Text>
        <Text className="text-[13px] leading-[18px] text-muted-foreground">
          PDFs and passwords stay on this phone and are never uploaded or saved. Saved summaries keep only structured totals, stay out of backups, stay on this phone, and never change your expense totals or balances.
        </Text>
        {pdfReaderAvailable ? (
          <Button variant="tinted" className="min-h-[48px]" disabled={pdfBusy} onPress={() => void onChoosePdf()}>
            {pdfBusy ? "Reading PDF on this phone…" : "Choose statement PDF"}
          </Button>
        ) : (
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            Automatic PDF reading is available in the installed Android app. You can record and review the key statement totals by hand below.
          </Text>
        )}
        {pdfNotice ? <Text className="text-[13px] leading-[18px] text-foreground">{pdfNotice}</Text> : null}
        {extractedMeta && extractedMeta.conflicts.length > 0 ? (
          <Text className="text-[13px] leading-[18px] text-destructive">
            {`Different values were found for: ${extractedMeta.conflicts.map((k) => CONFLICT_LABEL[k] ?? k).join(", ")}. Double-check them against your PDF.`}
          </Text>
        ) : null}
        {extractedSummary ? (
          <View className="gap-stack rounded-control bg-secondary px-item py-stack">
            <Text raw className="text-[13px] leading-[18px] text-foreground">{extractedSummary.text}</Text>
            <Text className="text-[12px] leading-[16px] text-muted-foreground">
              {extractedSummary.aiPhrased ? "Phrased offline from extracted totals" : "Built directly from extracted totals"}
            </Text>
          </View>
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
        <Field label={pageHint("totalDue") ? `Total due (₹) · ${pageHint("totalDue")}` : "Total due (₹)"}>
          <Input value={totalDue} onChangeText={setTotalDue} keyboardType="decimal-pad" inputMode="decimal" placeholder="12400" accessibilityLabel="Total due" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label={pageHint("minimumDue") ? `Minimum due (₹) · ${pageHint("minimumDue")}` : "Minimum due (₹)"}>
          <Input value={minDue} onChangeText={setMinDue} keyboardType="decimal-pad" inputMode="decimal" placeholder="620" accessibilityLabel="Minimum due" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label={pageHint("dueDate") ? `Due date (YYYY-MM-DD) · ${pageHint("dueDate")}` : "Due date (YYYY-MM-DD)"}>
          <Input value={dueDate} onChangeText={setDueDate} placeholder="2027-01-15" accessibilityLabel="Due date" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label={pageHint("fees") ? `Fees (₹) · ${pageHint("fees")}` : "Fees (₹)"}>
          <Input value={fees} onChangeText={setFees} keyboardType="decimal-pad" inputMode="decimal" placeholder="0" accessibilityLabel="Fees" className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label={pageHint("interest") ? `Interest (₹) · ${pageHint("interest")}` : "Interest (₹)"}>
          <Input value={interest} onChangeText={setInterest} keyboardType="decimal-pad" inputMode="decimal" placeholder="0" accessibilityLabel="Interest" className="min-h-[52px] text-[17px]" />
        </Field>
        {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
        <Button className="min-h-[52px]" onPress={onSave}>
          Save summary to history
        </Button>
      </View>

      {CARD_BILL_SYNC_UI_ENABLED && session ? (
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

      <Sheet open={passwordSheetOpen} onClose={onCancelPassword} title="Unlock statement PDF">
        <Text className="text-[15px] leading-[20px] text-muted-foreground">
          Enter the PDF password to unlock this statement on your phone. It is never saved or sent anywhere.
        </Text>
        <Field label="PDF password" error={pdfPasswordError}>
          <Input
            value={pdfPassword}
            onChangeText={setPdfPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            autoFocus
            accessibilityLabel="Statement PDF password"
            className="min-h-[52px] text-[17px]"
          />
        </Field>
        <Button className="min-h-[52px]" disabled={!pdfPassword || pdfBusy} onPress={onSubmitPassword}>
          {pdfBusy ? "Unlocking on phone…" : "Unlock on phone"}
        </Button>
        <Button variant="ghost" className="min-h-[44px]" onPress={onCancelPassword}>
          Cancel
        </Button>
      </Sheet>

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
