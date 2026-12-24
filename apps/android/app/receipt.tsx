import { router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DemoNote, LoadError, OfflineBanner, Skeleton } from "@/components/paisa/remote";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { addReceipt, receiptsAvailable, receiptUri } from "@/lib/device/receipts";
import { readable } from "@/lib/layout";
import { reviewDraft } from "@/lib/reviewDraft";
import { api, messageOf, USE_MOCK_API } from "@/services/api";

/** Photograph or choose a bill. It is read into a draft and handed to the form to be checked. */
export default function ReceiptExpense() {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const insets = useSafeAreaInsets();
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const last = useRef<string | null>(null);
  const target = groupId ?? null;

  const read = async (name: string | null) => {
    last.current = name;
    setFailure(null);
    setReading(true);
    try {
      reviewDraft(await api.parseReceipt({ imageUri: name ? receiptUri(name) : null, groupId: target }), name);
    } catch (e) {
      setFailure(messageOf(e));
      setReading(false);
    }
  };

  const pick = async (from: "camera" | "library") => {
    setNote(null);
    const picked = await addReceipt(from);
    if ("name" in picked) return read(picked.name);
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
      ) : failure ? (
        <LoadError message={failure} onRetry={() => void read(last.current)} />
      ) : (
        <View className="gap-inset px-margin">
          <Text className="text-[17px] leading-[22px] text-foreground">Take a clear photo of the whole bill. Paisa reads the total and what it was for, then shows you a draft to check.</Text>
          {receiptsAvailable ? (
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
          )}
          {USE_MOCK_API ? (
            <Button variant={receiptsAvailable ? "ghost" : "tinted"} className="min-h-[52px]" onPress={() => void read(null)}>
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
          The photo is sent to Paisa's server only to be read, and the server discards it as soon as it has been. A copy stays on this phone with the expense if you save it.
        </Text>
        <DemoNote>Demo mode: no server is connected yet, so a photo is not read and the draft is a stand-in.</DemoNote>
      </View>
    </ScrollView>
  );
}
