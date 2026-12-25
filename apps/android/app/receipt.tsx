import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DemoNote, LoadError, OfflineBanner, Skeleton } from "@/components/paisa/remote";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { modelGenerate, useModelStatus } from "@/lib/device/model";
import { ocrAvailable, recognizeText } from "@/lib/device/ocr";
import { addReceipt, receiptsAvailable, receiptUri, removeReceiptFile } from "@/lib/device/receipts";
import { readable } from "@/lib/layout";
import { refineReceiptOcr } from "@/lib/paisa/ocr/aiReceipt";
import { canReadImages, decideImageRead } from "@/lib/paisa/ocr/availability";
import { parseReceiptOcrText } from "@/lib/paisa/ocr/parse";
import type { AiDraft } from "@/lib/paisa/social";
import { getDb } from "@/lib/paisa/store";
import { reviewDraft } from "@/lib/reviewDraft";
import { api, messageOf, USE_MOCK_API } from "@/services/api";

/** Photograph or choose a bill. Reads locally first; only uploads after explicit per-photo approval. */
export default function ReceiptExpense() {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const insets = useSafeAreaInsets();
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [askUpload, setAskUpload] = useState<{ name: string; draft: AiDraft | null } | null>(null);
  // null while asking the server, so nobody is offered a server upload before the answer is known.
  const [serverReadingOn, setServerReadingOn] = useState<boolean | null>(null);
  const modelStatus = useModelStatus();
  const last = useRef<string | null>(null);
  const pendingFile = useRef<string | null>(null);
  const handedOff = useRef(false);
  const target = groupId ?? null;
  const readingOn = canReadImages(ocrAvailable, serverReadingOn);

  useEffect(() => {
    return () => {
      if (!handedOff.current && pendingFile.current) {
        removeReceiptFile(pendingFile.current);
        pendingFile.current = null;
      }
    };
  }, []);

  const handOffDraft = (draft: AiDraft, name: string | null) => {
    handedOff.current = true;
    pendingFile.current = null;
    reviewDraft(draft, name);
  };

  useEffect(() => {
    if (USE_MOCK_API) {
      setServerReadingOn(false);
      return;
    }
    api.aiCapabilities().then((caps) => setServerReadingOn(caps.receiptReading)).catch(() => setServerReadingOn(false));
  }, []);

  const readLocally = async (name: string | null) => {
    last.current = name;
    setFailure(null);
    setAskUpload(null);
    setReading(true);
    try {
      const uri = name ? receiptUri(name) : null;
      if (name === null && USE_MOCK_API) {
        handOffDraft(await api.parseReceipt({ imageUri: null, groupId: target }), null);
        return;
      }
      let localDraft: AiDraft | null = null;
      if (uri && ocrAvailable) {
        const text = await recognizeText(uri);
        if (text) {
          const categories = getDb().categories.filter((c) => !c.deletedAt).map((c) => c.name);
          const rules = parseReceiptOcrText(text);
          const generate = modelGenerate(modelStatus);
          const parsed = generate ? await refineReceiptOcr(generate, text, rules, categories) : rules;
          localDraft = {
            source: "receipt",
            title: parsed.title,
            amountPaise: parsed.amountPaise,
            currency: getDb().settings.currencyCode,
            payer: null,
            splitMethod: "equal",
            participants: [],
            groupId: target,
            date: parsed.date,
            category: parsed.categoryHint,
            lineItems: [],
            sample: false,
          };
        }
      }
      const decision = decideImageRead({
        localFoundValue: localDraft?.amountPaise != null,
        serverCapability: serverReadingOn,
        consentForThisImage: false,
      });
      if (decision === "use-local" && localDraft) {
        handOffDraft(localDraft, name);
        return;
      }
      if (decision === "ask-upload" && name) {
        setAskUpload({ name, draft: localDraft });
        setReading(false);
        return;
      }
      if (localDraft) {
        handOffDraft(localDraft, name);
        return;
      }
      setFailure("Could not read text from that bill. Try a clearer photo, or type it in.");
      setReading(false);
    } catch (e) {
      setFailure(messageOf(e));
      setReading(false);
    }
  };

  const uploadApproved = async (name: string) => {
    const decision = decideImageRead({
      localFoundValue: false,
      serverCapability: serverReadingOn,
      consentForThisImage: true,
    });
    if (decision !== "upload") return;
    setAskUpload(null);
    setFailure(null);
    setReading(true);
    try {
      const uri = receiptUri(name);
      handOffDraft(await api.parseReceipt({ imageUri: uri, groupId: target }), name);
    } catch (e) {
      setFailure(messageOf(e));
      setReading(false);
    }
  };

  const pick = async (from: "camera" | "library") => {
    setNote(null);
    setAskUpload(null);
    const picked = await addReceipt(from);
    if ("name" in picked) {
      if (pendingFile.current && pendingFile.current !== picked.name) {
        removeReceiptFile(pendingFile.current);
      }
      pendingFile.current = picked.name;
      handedOff.current = false;
      return readLocally(picked.name);
    }
    if (picked.problem === "denied") setNote("Paisa can't use the camera. Allow it in the phone's settings, or choose a photo instead.");
    if (picked.problem === "failed") setNote("That photo could not be opened. Try another one.");
  };

  return (
    <ScrollView className="bg-background" contentContainerStyle={{ ...readable, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}>
      <OfflineBanner />
      {reading ? (
        <View>
          <Text className="px-margin text-[17px] leading-[22px] text-foreground">Reading the bill…</Text>
          <Skeleton rows={3} />
        </View>
      ) : askUpload ? (
        <View className="gap-inset px-margin">
          <Text className="text-[17px] leading-[22px] text-foreground">
            {ocrAvailable
              ? "Paisa could not read the total on this phone."
              : "On-device bill reading is not available in this version of the app."}
          </Text>
          <Text className="text-[15px] leading-[20px] text-muted-foreground">
            Sending sends this photo to Paisa's server only to read it. The server discards it right after.
          </Text>
          <Button className="min-h-[52px]" onPress={() => void uploadApproved(askUpload.name)}>
            Send this photo to Paisa for reading
          </Button>
          {askUpload.draft ? (
            <Button variant="tinted" className="min-h-[52px]" onPress={() => reviewDraft(askUpload.draft!, askUpload.name)}>
              Review what was found
            </Button>
          ) : null}
          <Button variant="ghost" className="min-h-[44px]" onPress={() => { setAskUpload(null); router.replace({ pathname: "/quick", params: target ? { groupId: target } : {} }); }}>
            Type it instead
          </Button>
        </View>
      ) : failure ? (
        <View className="gap-inset px-margin">
          <LoadError message={failure} onRetry={() => void readLocally(last.current)} />
          <Button variant="tinted" className="min-h-[52px]" onPress={() => router.replace({ pathname: "/quick", params: target ? { groupId: target } : {} })}>
            Type it instead
          </Button>
        </View>
      ) : (
        <View className="gap-inset px-margin">
          <Text className="text-[17px] leading-[22px] text-foreground">
            {!readingOn && serverReadingOn === false && !USE_MOCK_API
              ? "Reading bill photos is not switched on yet, so Paisa cannot read a photo for you. You can still type the expense in — it takes a minute."
              : "Take a clear photo of the whole bill. Paisa reads the total and what it was for, then shows you a draft to check."}
          </Text>
          {!ocrAvailable && serverReadingOn === null ? (
            <Text className="text-[15px] leading-[20px] text-muted-foreground">Checking whether bill reading is available…</Text>
          ) : readingOn ? (
            receiptsAvailable ? (
              <>
                <Button className="min-h-[52px]" onPress={() => void pick("camera")}>
                  Take a photo
                </Button>
                <Button variant="tinted" className="min-h-[52px]" onPress={() => void pick("library")}>
                  Choose a photo
                </Button>
              </>
            ) : (
              <Text className="text-[15px] leading-[20px] text-muted-foreground">Taking or choosing a photo works in the installed app.</Text>
            )
          ) : null}
          {USE_MOCK_API ? (
            <Button variant={receiptsAvailable ? "ghost" : "tinted"} className="min-h-[52px]" onPress={() => void readLocally(null)}>
              Try with a sample bill
            </Button>
          ) : null}
          {note ? <Text className="text-[15px] leading-[20px] text-destructive">{note}</Text> : null}
          <Button variant="ghost" className="min-h-[44px]" onPress={() => router.replace({ pathname: "/quick", params: target ? { groupId: target } : {} })}>
            Type it instead
          </Button>
        </View>
      )}
      <View className="gap-stack px-margin">
        <Text className="text-[13px] leading-[18px] text-muted-foreground">
          {ocrAvailable
            ? "Photos are read on this phone first and are never uploaded unless you approve sending one. A copy stays on this phone with the expense if you save it."
            : serverReadingOn
              ? "A photo is only sent to Paisa's server when you tap Send this photo to Paisa for reading, and the server discards it right after."
              : "While reading is off, no photo is sent anywhere."}
        </Text>
        {!ocrAvailable ? <DemoNote>Demo mode: no server is connected yet, so a photo is not read and the draft is a stand-in.</DemoNote> : null}
      </View>
    </ScrollView>
  );
}
