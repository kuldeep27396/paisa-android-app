import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type Svg from "react-native-svg";

import { Field, Kicker, Sheet, useMoney } from "@/components/paisa/kit";
import { QrCode } from "@/components/paisa/QrCode";
import { Button } from "@/components/ui/Button";
import { SlideToConfirm } from "@/components/ui/SlideToConfirm";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { copyText } from "@/lib/device/clipboard";
import { canShareImage, shareImage } from "@/lib/device/files";
import { ocrAvailable, recognizeText } from "@/lib/device/ocr";
import { addReceipt, receiptsAvailable, receiptUri, removeReceiptFile } from "@/lib/device/receipts";
import { openUpiApp, shareMessage } from "@/lib/device/upi";
import { success } from "@/lib/haptics";
import type { Debt } from "@/lib/paisa/domain/types";
import { settleFriend, undoSettlements } from "@/lib/paisa/extras";
import * as svc from "@/lib/paisa/services";
import { canReadImages, decideImageRead } from "@/lib/paisa/ocr/availability";
import { parseUpiOcrText } from "@/lib/paisa/ocr/parse";
import { payerSaysPaid, receiverConfirms, setUtr, startPending } from "@/lib/paisa/social";
import { act, actWith, useDb } from "@/lib/paisa/store";
import { upiPayLink, upiRequestMessage } from "@/lib/paisa/upi/upi";
import { todayIso } from "@/lib/paisa/utils/date";
import { api, messageOf } from "@/services/api";

interface Props {
  /** A debt between me and one other person, or null when the sheet is closed. */
  debt: Debt | null;
  groupId: string;
  groupName: string;
  /** The debt is the total between the two of us across every group; confirming clears each group's part. */
  allGroups?: boolean;
  onClose: () => void;
  /** Opens the plain payment form, for cash or a different amount. */
  onRecordManually: (debt: Debt) => void;
}

type Step = "start" | "confirm";

/**
 * Pay someone, or ask them to pay, over UPI. Paisa only hands the details to a UPI app:
 * it never learns whether money moved, so nothing is recorded until the person says so.
 */
export function UpiSheet({ debt, groupId, groupName, allGroups, onClose, onRecordManually }: Props) {
  const db = useDb();
  const money = useMoney();
  const toast = useToast();
  const svgRef = useRef<Svg | null>(null);
  const debtKey = debt ? `${debt.fromPersonId}-${debt.toPersonId}-${debt.amountPaise}` : null;
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("start");
  const [opened, setOpened] = useState(true);
  const [upiText, setUpiText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // The payment written down as waiting when the UPI app was opened; one per group when the debt spans several.
  const [pendingIds, setPendingIds] = useState<string[] | null>(null);
  const [proof, setProof] = useState<string | null>(null);
  const [readingProof, setReadingProof] = useState(false);
  const [pendingProofName, setPendingProofName] = useState<string | null>(null);
  // Asked once, so nobody is asked for a server upload before it is known whether server reading is enabled.
  const [screenshotReading, setScreenshotReading] = useState<boolean | null>(null);
  const canReadScreenshot = canReadImages(ocrAvailable, screenshotReading);
  useEffect(() => {
    api.aiCapabilities().then((caps) => setScreenshotReading(caps.screenshotReading)).catch(() => setScreenshotReading(false));
  }, []);
  const pendingProofRef = useRef<string | null>(null);
  pendingProofRef.current = pendingProofName;
  useEffect(() => () => {
    if (pendingProofRef.current) removeReceiptFile(pendingProofRef.current);
  }, []);
  // Start over whenever the sheet is opened for a different debt.
  if (debtKey !== shownKey) {
    setShownKey(debtKey);
    setStep("start");
    setOpened(true);
    setUpiText("");
    setError(null);
    setNote(null);
    setPendingIds(null);
    setProof(null);
    if (pendingProofRef.current) removeReceiptFile(pendingProofRef.current);
    setPendingProofName(null);
  }

  const me = svc.me(db);
  if (!debt || !me) return <Sheet open={false} onClose={onClose} title="">{null}</Sheet>;

  const paying = debt.fromPersonId === me.id;
  const other = db.people.find((p) => p.id === (paying ? debt.toPersonId : debt.fromPersonId));
  const otherName = other?.name ?? "them";
  const payee = paying ? other : me;
  const amount = money(debt.amountPaise);
  const payeeUpiId = payee?.upiId ?? null;
  const link = payee && payeeUpiId ? upiPayLink({ payeeUpiId, payeeName: payee.name, amountPaise: debt.amountPaise, note: `Paisa ${groupName}` }) : null;

  const saveUpiId = () => {
    if (!payee) return;
    try {
      act((current) => svc.updatePerson(current, payee.id, { upiId: upiText }));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  /** Writes the payment down as waiting. It changes no balance until it is confirmed. */
  const begin = (): string[] => {
    if (pendingIds) return pendingIds;
    const ids = actWith((current) => {
      const made = allGroups && other
        ? settleFriend(current, other.id, todayIso(), "UPI")
        : (() => {
            const one = svc.createSettlement(current, { groupId, fromPersonId: debt.fromPersonId, toPersonId: debt.toPersonId, amountPaise: debt.amountPaise, date: todayIso(), note: "UPI" });
            return { db: one.db, settlementIds: [one.settlement.id] };
          })();
      return { db: startPending(made.db, made.settlementIds), ids: made.settlementIds };
    }).ids;
    setPendingIds(ids);
    return ids;
  };

  const openApp = async () => {
    if (!link) return;
    try {
      begin();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That could not be saved");
      return;
    }
    setOpened(await openUpiApp(link));
    setStep("confirm");
  };

  const paidAnotherWay = () => {
    try {
      begin();
      setOpened(true);
      setStep("confirm");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  /** "Yes, I paid": settled at once for a guest, still waiting when the friend confirms on their own phone. */
  const sayPaid = () => {
    const ids = pendingIds ?? [];
    const waits = receiverConfirms(db, debt.toPersonId);
    act((current) => payerSaysPaid(current, ids));
    success();
    toast.show(
      waits
        ? { message: `Waiting for ${otherName} to confirm ${amount}` }
        : { message: `You paid ${otherName} ${amount}`, action: { label: "Undo", onPress: () => act((current) => undoSettlements(current, ids)) } },
    );
    onClose();
  };

  const didNotPay = () => {
    const ids = pendingIds ?? [];
    act((current) => undoSettlements(current, ids));
    onClose();
  };

  const clearPendingProof = () => {
    if (pendingProofRef.current) {
      removeReceiptFile(pendingProofRef.current);
      pendingProofRef.current = null;
    }
    setPendingProofName(null);
  };

  /** A screenshot of the payment is read locally first; server upload happens only after explicit per-image approval. */
  const addProof = async () => {
    setProof(null);
    clearPendingProof();
    const picked = await addReceipt("library");
    if (!("name" in picked)) return;
    const uri = receiptUri(picked.name);
    if (!uri) {
      removeReceiptFile(picked.name);
      return;
    }
    setReadingProof(true);
    let keepTemp = false;
    try {
      const localText = ocrAvailable ? await recognizeText(uri) : null;
      const localReading = localText ? parseUpiOcrText(localText) : null;
      const decision = decideImageRead({
        localFoundValue: Boolean(localReading?.utr),
        serverCapability: screenshotReading,
        consentForThisImage: false,
      });
      if (decision === "use-local" && localReading?.utr) {
        const utr = localReading.utr;
        act((current) => setUtr(current, pendingIds ?? [], utr));
        setProof(localReading.amountPaise !== null && localReading.amountPaise !== debt.amountPaise
          ? `UPI reference ${utr} saved. The screenshot shows ${money(localReading.amountPaise)}, not ${amount}; check which is right.`
          : `UPI reference ${utr} saved with this payment.`);
        return;
      }
      if (decision === "ask-upload") {
        keepTemp = true;
        pendingProofRef.current = picked.name;
        setPendingProofName(picked.name);
        setProof("No UPI reference could be read on this phone. Send this photo to Paisa's server to read it? The server discards it right after.");
        return;
      }
      setProof("No UPI reference number could be read from that screenshot.");
    } catch (e) {
      setProof(messageOf(e));
    } finally {
      if (!keepTemp) removeReceiptFile(picked.name);
      setReadingProof(false);
    }
  };

  const uploadApprovedProof = async () => {
    const name = pendingProofRef.current;
    if (!name) return;
    const decision = decideImageRead({
      localFoundValue: false,
      serverCapability: screenshotReading,
      consentForThisImage: true,
    });
    if (decision !== "upload") {
      clearPendingProof();
      return;
    }
    const uri = receiptUri(name);
    if (!uri) {
      clearPendingProof();
      return;
    }
    setReadingProof(true);
    setProof(null);
    try {
      const reading = await api.parseUpiScreenshot({ imageUri: uri });
      if (!reading.read) setProof("Demo mode: no server is connected yet, so the screenshot was not read.");
      else if (!reading.utr) setProof("No UPI reference number could be read from that screenshot.");
      else {
        const utr = reading.utr;
        act((current) => setUtr(current, pendingIds ?? [], utr));
        setProof(reading.amountPaise !== null && reading.amountPaise !== debt.amountPaise
          ? `UPI reference ${utr} saved. The screenshot shows ${money(reading.amountPaise)}, not ${amount}; check which is right.`
          : `UPI reference ${utr} saved with this payment.`);
      }
    } catch (e) {
      setProof(messageOf(e));
    } finally {
      clearPendingProof();
      setReadingProof(false);
    }
  };

  const copyDetails = async () => {
    if (!payeeUpiId) return;
    const copied = await copyText(`${payeeUpiId}\n${amount}`);
    setNote(copied ? "UPI ID and amount copied." : "Copying is not available here. Press and hold the UPI ID to copy it.");
  };

  const record = () => {
    try {
      const ids = allGroups && other
        ? actWith((current) => settleFriend(current, other.id, todayIso(), "UPI")).settlementIds
        : [actWith((current) => svc.createSettlement(current, { groupId, fromPersonId: debt.fromPersonId, toPersonId: debt.toPersonId, amountPaise: debt.amountPaise, date: todayIso(), note: "UPI" })).settlement.id];
      success();
      toast.show({
        message: paying ? `You paid ${otherName} ${amount}` : `${otherName} paid you ${amount}`,
        action: { label: "Undo", onPress: () => act((current) => undoSettlements(current, ids)) },
      });
      onClose();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  const sendRequest = async () => {
    if (!payeeUpiId) return;
    const sent = await shareMessage(upiRequestMessage({ toName: otherName, amountText: amount, groupName, myUpiId: payeeUpiId }));
    setNote(sent ? null : "Sending a message works in the installed app. For now, let them scan the code above.");
  };

  const shareQr = () => {
    const svg = svgRef.current;
    if (!svg) return;
    svg.toDataURL((base64) => {
      shareImage("paisa-upi-request.png", base64).catch(() => setNote("The code could not be shared. Send the message instead."));
    }, { width: 720, height: 720 });
  };

  const body = "text-[17px] leading-[24px] text-foreground";
  const quiet = "text-[13px] leading-[18px] text-muted-foreground";
  const manual = (
    <Button
      variant="ghost"
      onPress={() => {
        onClose();
        onRecordManually(debt);
      }}
    >
      Paid another way? Record it
    </Button>
  );

  let title: string;
  let content: React.ReactNode;

  if (!payeeUpiId) {
    title = paying ? `Pay ${otherName} ${amount}` : `Request ${amount}`;
    content = (
      <>
        <Text className={body}>
          {paying ? `Add ${otherName}'s UPI ID to pay them from your UPI app.` : `Add your UPI ID so ${otherName} knows where to pay you.`}
        </Text>
        <Field label={paying ? `${otherName}'s UPI ID` : "Your UPI ID"} error={error}>
          <Input
            value={upiText}
            onChangeText={setUpiText}
            placeholder="name@bank"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            accessibilityLabel={paying ? `${otherName}'s UPI ID` : "Your UPI ID"}
            className="min-h-[52px] text-[17px]"
          />
        </Field>
        <Text className={quiet}>{paying ? "Check it with them before you pay." : "Friends and people in your groups can see it, so they can pay you."}</Text>
        <Button onPress={saveUpiId} disabled={!upiText.trim()} className={upiText.trim() ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
          Save UPI ID
        </Button>
        {manual}
      </>
    );
  } else if (step === "confirm") {
    title = paying ? "Did it go through?" : `Did ${otherName} pay you?`;
    content = (
      <>
        {paying && !opened ? (
          <Text className={body}>No UPI app could be opened here. You can still pay {otherName} at {payeeUpiId} from any UPI app.</Text>
        ) : null}
        <Text className={body}>
          {paying
            ? `Paisa can't see your UPI app, so it doesn't know if ${amount} reached ${otherName}. Nothing is recorded until you say so.`
            : `Paisa can't see your bank, so check that ${amount} from ${otherName} has arrived. Nothing is recorded until you say so.`}
        </Text>
        {note ? <Text className="text-[13px] leading-[18px] text-destructive">{note}</Text> : null}
        {paying && receiverConfirms(db, debt.toPersonId) ? (
          <Text className={quiet}>{`${otherName} uses Paisa, so your balance changes once they confirm they received it.`}</Text>
        ) : null}
        <View className="items-center gap-inline rounded-card border border-border bg-card px-inset py-item">
          <Kicker>{paying ? "You paid" : "You received"}</Kicker>
          <Text mono className="text-[28px] font-bold leading-[34px] text-foreground">{amount}</Text>
        </View>
        <SlideToConfirm label={paying ? "Slide to mark paid" : "Slide to mark received"} onConfirm={paying ? sayPaid : record} />
        <Button variant="tinted" className="min-h-[52px]" onPress={paying ? didNotPay : onClose}>
          {paying ? "No, it didn't go through" : "Not yet"}
        </Button>
        {paying && canReadScreenshot ? (
          <Button variant="ghost" onPress={addProof} disabled={readingProof || !receiptsAvailable} className={readingProof || !receiptsAvailable ? "opacity-40" : undefined}>
            {readingProof ? "Reading the screenshot…" : "Add payment screenshot"}
          </Button>
        ) : null}
        {paying && pendingProofName && screenshotReading === true ? (
          <View className="gap-stack">
            <Button variant="tinted" className="min-h-[44px]" disabled={readingProof} onPress={() => void uploadApprovedProof()}>
              Send this photo to Paisa for reading
            </Button>
            <Button variant="ghost" className="min-h-[44px]" disabled={readingProof} onPress={() => { clearPendingProof(); setProof(null); }}>
              Cancel
            </Button>
          </View>
        ) : null}
        {paying && !receiptsAvailable ? <Text className={quiet}>Adding a screenshot works in the installed app.</Text> : null}
        {paying && receiptsAvailable && !canReadScreenshot ? <Text className={quiet}>Reading payment screenshots is not switched on yet. You can still mark it paid below.</Text> : null}
        {proof ? <Text className={quiet}>{proof}</Text> : null}
        {paying ? (
          <Button variant="ghost" onPress={openApp}>
            Try again
          </Button>
        ) : null}
      </>
    );
  } else if (paying) {
    title = `Pay ${otherName} ${amount}`;
    content = (
      <>
        <Text className={body}>
          Your UPI app opens with {otherName}'s UPI ID and {amount} filled in. You approve the payment there, then come back here.
        </Text>
        <View className="gap-inline rounded-control border border-border bg-card px-inset py-item">
          <Text className={quiet}>Paying to</Text>
          <Text raw className="text-[17px] font-semibold leading-[22px] text-foreground">{otherName}</Text>
          <Text raw selectable className="text-[17px] leading-[22px] text-foreground">{payeeUpiId}</Text>
          <Text className={quiet}>{other?.linkedUserId ? `From ${otherName}'s own Paisa profile` : `Typed in on this phone. Check it with ${otherName} before you pay.`}</Text>
          <Text className="pt-stack text-[28px] font-semibold leading-[34px] text-foreground" style={{ fontVariant: ["tabular-nums"] }}>{amount}</Text>
        </View>
        <Button className="min-h-[52px]" onPress={openApp}>
          Pay with UPI app
        </Button>
        {link ? <QrCode value={link} svgRef={svgRef} size={180} label={`UPI QR code to pay ${otherName} ${amount}`} /> : null}
        <Text className={`text-center ${quiet}`}>If your UPI app won't open from here, scan this code from another phone or a screenshot.</Text>
        <Button variant="tinted" className="min-h-[52px]" onPress={copyDetails}>
          Copy UPI ID and amount
        </Button>
        {note ? <Text className={`text-center ${quiet}`}>{note}</Text> : null}
        <Button variant="tinted" className="min-h-[52px]" onPress={paidAnotherWay}>
          I've paid with the code or the copied details
        </Button>
        {manual}
      </>
    );
  } else {
    title = `Request ${amount}`;
    content = (
      <>
        {link ? <QrCode value={link} svgRef={svgRef} label={`UPI QR code to pay you ${amount}`} /> : null}
        <Text className="text-center text-[15px] leading-[20px] text-foreground">
          {otherName} can scan this in any UPI app to pay {amount} to {payeeUpiId}.
        </Text>
        {note ? <Text className={`text-center ${quiet}`}>{note}</Text> : null}
        <Button className="min-h-[52px]" onPress={sendRequest}>
          Send request as a message
        </Button>
        {canShareImage ? (
          <Button variant="tinted" className="min-h-[52px]" onPress={shareQr}>
            Share the QR code
          </Button>
        ) : null}
        <Button variant="tinted" className="min-h-[52px]" onPress={() => { setNote(null); setStep("confirm"); }}>
          {`${otherName} has paid me`}
        </Button>
        {manual}
      </>
    );
  }

  return (
    <Sheet open onClose={onClose} title={title}>
      {content}
    </Sheet>
  );
}
