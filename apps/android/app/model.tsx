import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Toggle } from "@/components/native";
import { ConfirmSheet, Icon } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { cancelDownload, deleteModel, downloadModel, engineAvailable, useModelStatus } from "@/lib/device/model";
import { readable } from "@/lib/layout";
import { AI_MODEL, megabytes } from "@/lib/paisa/ai/models";
import * as svc from "@/lib/paisa/services";
import { act, useDb } from "@/lib/paisa/store";
import { useThemeColors } from "@/lib/theme";

const POINTS: [string, string][] = [
  ["Runs on this phone", "Nothing you type or say is uploaded. The download is the only time Paisa uses the internet."],
  ["Fills in the gaps", "It guesses the category and a short description when the built-in rules can't, and words your summaries more naturally."],
  ["Never does the maths", "Every figure comes from the app. If the model mentions a number the app didn't work out, its sentence is thrown away."],
];

export default function Model() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const c = useThemeColors();
  const status = useModelStatus();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const wifiOnly = db.settings.wifiOnly;
  const size = megabytes(AI_MODEL.sizeBytes);
  const start = () => {
    act((d) => svc.updateSettings(d, { aiModelDisabled: false }));
    void downloadModel({ wifiOnly });
  };

  return (
    <ScrollView className="bg-background" contentContainerStyle={{ ...readable, paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 32 }}>
      <View className="gap-stack">
        <Text accessibilityRole="header" className="text-[28px] font-bold leading-[34px] tracking-tight text-foreground">
          {status.state === "ready" ? "The AI model is on this phone" : "A small AI model for your phone"}
        </Text>
        <Text className="text-[17px] leading-[24px] text-muted-foreground">
          A local model, {size}. It is good at short guesses and one or two sentences. It only sees what you typed or said and figures the app has already worked out.
        </Text>
      </View>

      <View className="gap-inset">
        {POINTS.map(([title, detail]) => (
          <View key={title} className="gap-inline">
            <Text className="text-[17px] font-semibold leading-[22px] text-foreground">{title}</Text>
            <Text className="text-[15px] leading-[20px] text-muted-foreground">{detail}</Text>
          </View>
        ))}
      </View>

      {!engineAvailable ? (
        <View className="flex-row items-start gap-item rounded-card bg-secondary p-inset">
          <Icon name="info.circle" android="info" size={20} color={c.mutedForeground} />
          <Text className="flex-1 text-[15px] leading-[20px] text-foreground">
            The AI model can only run in the installed app. Everything else works without it.
          </Text>
        </View>
      ) : status.state === "downloading" ? (
        <View className="gap-item">
          <View className="h-[8px] overflow-hidden rounded-full bg-secondary" accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round((status.bytesWritten / status.bytesTotal) * 100) }}>
            <View className="h-[8px] rounded-full bg-primary" style={{ width: `${Math.min(100, (status.bytesWritten / status.bytesTotal) * 100)}%` }} />
          </View>
          <Text className="text-[15px] leading-[20px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {megabytes(status.bytesWritten)} of {megabytes(status.bytesTotal)}. You can keep using the app.
          </Text>
          <Button variant="tinted" onPress={cancelDownload} className="min-h-[52px]">
            Cancel download
          </Button>
        </View>
      ) : status.state === "ready" ? (
        <Button variant="tinted" onPress={() => setConfirmDelete(true)} className="min-h-[52px]">
          {`Delete the model and free ${size}`}
        </Button>
      ) : (
        <View className="gap-item">
          {status.state === "failed" ? <Text className="text-[15px] leading-[20px] text-destructive">{status.message}</Text> : null}
          <Toggle label="Wi-Fi only" detail="Don't use mobile data for the download" value={wifiOnly} onChange={(next) => act((d) => svc.updateSettings(d, { wifiOnly: next }))} />
          <Button onPress={start} disabled={status.state === "checking"} className="min-h-[52px]">
            {status.state === "failed" ? "Try again" : `Download, ${size}`}
          </Button>
        </View>
      )}

      <ConfirmSheet
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete the AI model?"
        message={`This frees ${size}. Paisa goes back to its built-in rules and plain sentences. You can download the model again later.`}
        confirmLabel="Delete model"
        onConfirm={() => {
          act((d) => svc.updateSettings(d, { aiModelDisabled: true }));
          void deleteModel();
        }}
      />
    </ScrollView>
  );
}
