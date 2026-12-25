import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { Field, Sheet, shortDate } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { randomBytes } from "@/lib/device/files";
import { success } from "@/lib/haptics";
import { utf8Encode } from "@/lib/paisa/backup/bytes";
import { writeBackup } from "@/lib/paisa/backup/backup";
import { useDb } from "@/lib/paisa/store";
import { nowIso } from "@/lib/paisa/utils/date";
import { useSession } from "@/lib/session";
import { api, messageOf, newIdempotencyKey, type BackupCapabilities, type BackupSnapshotMeta } from "@/services/api";

const CLOUD_PASSPHRASE_MIN = 6;

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Optional managed encrypted cloud backup section.
 * Stays hidden when signed out or when the server keeps `BACKUP_STORAGE_PROVIDER=none`.
 * Passphrases never leave the phone; downloads verify SHA-256 locally before opening.
 */
export function CloudBackup({ onRestore }: { onRestore: (text: string) => Promise<void> }) {
  const db = useDb();
  const session = useSession();
  const toast = useToast();
  const [caps, setCaps] = useState<BackupCapabilities | null>(null);
  const [snapshots, setSnapshots] = useState<BackupSnapshotMeta[]>([]);
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState<"upload" | "restore" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    if (!session) {
      setCaps(null);
      setSnapshots([]);
      return;
    }
    try {
      const nextCaps = await api.backupCapabilities();
      setCaps(nextCaps);
      if (nextCaps.enabled) {
        setSnapshots(await api.listBackups());
      } else {
        setSnapshots([]);
      }
    } catch {
      setCaps(null);
      setSnapshots([]);
    }
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!session || !caps?.enabled) return null;

  const upload = async () => {
    if (passphrase.length < CLOUD_PASSPHRASE_MIN) return;
    setBusy("upload");
    setError(null);
    try {
      const envelope = await writeBackup(db, { exportedAt: nowIso(), passphrase, randomBytes });
      const size = utf8Encode(envelope).byteLength;
      if (size > caps.maxBytes) {
        setError("That backup is too large for cloud storage. Save a local backup file or use Google Drive instead.");
        setBusy(null);
        return;
      }
      await api.createBackup(envelope, newIdempotencyKey());
      setPassphrase("");
      setSnapshots(await api.listBackups());
      success();
      toast.show({ message: "Encrypted backup saved" });
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(null);
  };

  const restoreSnapshot = async (snapshot: BackupSnapshotMeta) => {
    setBusy("restore");
    setError(null);
    try {
      const text = await api.downloadBackup(snapshot.id);
      const digest = bytesToHex(sha256(utf8Encode(text)));
      if (digest !== snapshot.sha256) {
        setError("That cloud backup failed an integrity check. Nothing on your phone was changed.");
        setBusy(null);
        return;
      }
      await onRestore(text);
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(null);
  };

  const removeOne = async (snapshotId: string) => {
    setBusy("delete");
    setError(null);
    try {
      await api.deleteBackup(snapshotId);
      setSnapshots((prev) => prev.filter((s) => s.id !== snapshotId));
      toast.show({ message: "Cloud backup removed" });
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(null);
  };

  const removeAll = async () => {
    setConfirmClear(false);
    setBusy("delete");
    setError(null);
    try {
      await api.deleteAllBackups(true);
      setSnapshots([]);
      toast.show({ message: "All cloud backups removed" });
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(null);
  };

  return (
    <View className="gap-item">
      <Text accessibilityRole="header" className="text-[22px] font-bold leading-[28px] text-foreground">
        Encrypted cloud backup
      </Text>
      <Text className="text-[15px] leading-[20px] text-muted-foreground">
        {`Uploads a locked AES-256-GCM copy (keeps newest ${caps.keepCount}). Your passphrase never leaves this phone. Bill summaries and photos are excluded.`}
      </Text>
      <Field label="Passphrase for cloud backup">
        <Input
          value={passphrase}
          onChangeText={setPassphrase}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          placeholder="At least 6 characters"
          accessibilityLabel="Passphrase for cloud backup"
          className="min-h-[52px] text-[17px]"
        />
      </Field>
      <Button onPress={() => void upload()} disabled={passphrase.length < CLOUD_PASSPHRASE_MIN || busy !== null} className={passphrase.length >= CLOUD_PASSPHRASE_MIN ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
        {busy === "upload" ? "Locking and uploading…" : "Back up encrypted copy"}
      </Button>

      {snapshots.length > 0 ? (
        <View className="gap-stack">
          {snapshots.map((snap) => (
            <View key={snap.id} className="gap-stack border-b-hairline border-border py-item">
              <View className="flex-row items-center justify-between gap-item">
                <Text raw className="text-[15px] font-semibold text-foreground">
                  {shortDate(snap.createdAt.slice(0, 10))}
                </Text>
                <Text mono raw className="text-[13px] text-muted-foreground">
                  {`${formatBytes(snap.sizeBytes)} · ${snap.sha256.slice(0, 8)}`}
                </Text>
              </View>
              <View className="flex-row gap-stack">
                <Button variant="tinted" className="min-h-[44px] flex-1" disabled={busy !== null} onPress={() => void restoreSnapshot(snap)}>
                  Restore
                </Button>
                <Button variant="ghost" className="min-h-[44px]" disabled={busy !== null} onPress={() => void removeOne(snap.id)}>
                  Delete
                </Button>
              </View>
            </View>
          ))}
          <Button variant="ghost" className="min-h-[44px] self-start" disabled={busy !== null} onPress={() => setConfirmClear(true)}>
            Delete all cloud backups
          </Button>
        </View>
      ) : null}

      {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}

      <Sheet open={confirmClear} onClose={() => setConfirmClear(false)} title="Delete all cloud backups?">
        <Text className="text-[15px] leading-[20px] text-muted-foreground">
          This removes every saved encrypted cloud snapshot for your account. Records on this phone stay untouched.
        </Text>
        <Button className="min-h-[52px] bg-destructive" onPress={() => void removeAll()}>
          Delete all
        </Button>
        <Button variant="ghost" className="min-h-[44px]" onPress={() => setConfirmClear(false)}>
          Cancel
        </Button>
      </Sheet>
    </View>
  );
}
