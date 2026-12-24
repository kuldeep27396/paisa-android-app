import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { addReceipt, receiptsAvailable, receiptUri } from "@/lib/device/receipts";

import { Field } from "./kit";

/** A photo of the bill, kept with the expense on this phone. */
export function ReceiptField({ value, onChange }: { value: string | null; onChange: (name: string | null) => void }) {
  const [note, setNote] = useState<string | null>(null);
  const uri = value ? receiptUri(value) : null;

  const pick = async (from: "camera" | "library") => {
    setNote(null);
    const result = await addReceipt(from);
    if ("name" in result) onChange(result.name);
    else if (result.problem === "denied") setNote("Paisa is not allowed to use the camera. You can allow it in the phone's settings, or choose a photo instead.");
    else if (result.problem === "failed") setNote("The photo could not be added. Try again.");
  };

  return (
    <Field label="Bill photo" error={note}>
      {!receiptsAvailable ? (
        <Text className="text-[15px] leading-[20px] text-muted-foreground">Bill photos work in the installed app.</Text>
      ) : value ? (
        <View className="gap-stack">
          {uri ? (
            <Image source={{ uri }} contentFit="cover" accessibilityLabel="Photo of the bill" style={{ width: "100%", height: 220, borderRadius: 12 }} />
          ) : (
            <Text className="text-[15px] leading-[20px] text-muted-foreground">This expense had a bill photo, but the photo is not on this phone.</Text>
          )}
          <Button variant="ghost" onPress={() => onChange(null)}>
            Remove photo
          </Button>
        </View>
      ) : (
        <View className="flex-row gap-stack">
          <Button variant="tinted" className="min-h-[52px] flex-1" onPress={() => pick("camera")}>
            Take a photo
          </Button>
          <Button variant="tinted" className="min-h-[52px] flex-1" onPress={() => pick("library")}>
            Choose a photo
          </Button>
        </View>
      )}
      {receiptsAvailable ? <Text className="text-[13px] leading-[18px] text-muted-foreground">Kept on this phone. Photos are not part of the backup file.</Text> : null}
    </Field>
  );
}
