import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Text } from "@/components/ui/Text";
import { syncNow, useSyncStatus } from "@/lib/sync";
import type { SyncState } from "@/lib/paisa/sync/sync";

import { Icon, Pill } from "./kit";

/** One line for the top of Home: am I online, am I signed in, and how many changes are still only on this phone. */
export function syncLine(status: { signedIn: boolean; online: boolean; drafts: number; syncing: boolean; failed: boolean }): string {
  const drafts = `${status.drafts} ${status.drafts === 1 ? "draft" : "drafts"}`;
  if (!status.online) return status.drafts > 0 ? `Offline · ${drafts} waiting` : "Offline";
  if (!status.signedIn) return "Saved on this phone · Sign in to sync";
  if (status.syncing) return `Syncing · ${drafts} left`;
  if (status.drafts > 0) return status.failed ? `${drafts} waiting · tap to retry` : `${drafts} waiting`;
  return "Synced";
}

/** Sits in the top bar of Home. Tapping it while signed out opens sign-in; tapping waiting changes tries to sync now. */
export function SyncChip({ ink, quiet }: { ink: string; quiet: string }) {
  const status = useSyncStatus();
  const line = syncLine(status);
  const icon = !status.online ? "wifi_off" : !status.signedIn ? "cloud_off" : status.syncing ? "sync" : status.drafts > 0 ? "cloud_upload" : "cloud_done";
  const body = (
    <View className="min-h-[44px] flex-row items-center gap-stack">
      <Icon name="icloud" android={icon} size={18} color={status.online && status.drafts === 0 && status.signedIn ? quiet : ink} />
      <Text className="flex-1 text-[13px] leading-[18px]" style={{ color: quiet }}>{line}</Text>
    </View>
  );
  if (status.signedIn) {
    if (status.drafts > 0 || status.failed) {
      return (
        <Pressable accessibilityRole="button" accessibilityLabel={line} onPress={() => void syncNow()} className="active:opacity-60">
          {body}
        </Pressable>
      );
    }
    return <View accessibilityLabel={line}>{body}</View>;
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={line} onPress={() => router.push("/sign-in")} className="active:opacity-60">
      {body}
    </Pressable>
  );
}

const SYNC_LABEL: Record<SyncState, string> = { draft: "Pending", syncing: "Syncing", synced: "Synced" };
// Anything the AI read from speech or a bill photo is marked in gold.
const AI_SOURCES = new Set(["Voice", "Receipt"]);

/** The small labels under an expense: how it was entered, and whether the server has it. */
export function Badges({ source, sync, extra }: { source?: string | null; sync?: SyncState; extra?: string | null }) {
  const labels = [source, extra, sync ? SYNC_LABEL[sync] : null].filter((label): label is string => !!label);
  if (labels.length === 0) return null;
  return (
    <View className="mt-inline flex-row flex-wrap gap-inline">
      {labels.map((label) => (
        <Pill key={label} label={label} kind={AI_SOURCES.has(label) ? "gold" : label === "Synced" ? "owed" : label === "Pending" ? "strong" : "quiet"} />
      ))}
    </View>
  );
}
