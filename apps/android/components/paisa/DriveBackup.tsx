import { useState } from "react";
import { View } from "react-native";

import { GoogleButton } from "@/components/paisa/GoogleButton";
import { Field, Sheet, shortDate } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { backupToDrive, connectDrive, disconnectDrive, driveAvailable, driveConfigured, fetchDriveBackup, useDrive, useLegacyDrivePaused } from "@/lib/device/drive";
import { success } from "@/lib/haptics";
import { BackupError } from "@/lib/paisa/backup/backup";
import { hasBookRecords } from "@/lib/paisa/books";
import { DriveError, driveMessage } from "@/lib/paisa/drive/errors";
import { isBookReady, isSampleMode, useDb } from "@/lib/paisa/store";

export const DRIVE_PASSPHRASE_MIN = 6;
const said = (error: unknown) => (error instanceof DriveError || error instanceof BackupError ? error.message : driveMessage("failed"));

/**
 * The Google Drive part of the backup screen. `onRestore` gets the backup file's text and the saved passphrase,
 * and carries on with the same restore steps as a file picked by hand.
 */
export function DriveBackup({ onRestore }: { onRestore: (text: string, passphrase: string | null) => Promise<void> }) {
  const drive = useDrive();
  const legacyPaused = useLegacyDrivePaused();
  const toast = useToast();
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState<"connect" | "backup" | "restore" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askOff, setAskOff] = useState(false);
  // The "backup found" question steps aside once answered or closed; the same choices stay on the screen.
  const [asked, setAsked] = useState(false);
  // Check actual records and readiness (budgets, income, groups or unsent data count even with zero expenses).
  const db = useDb();
  const hasBook = !isSampleMode() && isBookReady() && hasBookRecords(db);

  const run = async (kind: NonNullable<typeof busy>, work: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await work();
    } catch (e) {
      if (!(e instanceof DriveError && e.problem === "cancelled")) setError(said(e));
    }
    setBusy(null);
  };

  const backUp = () =>
    run("backup", async () => {
      setAsked(true);
      await backupToDrive();
      success();
      toast.show({ message: "Saved to Google Drive" });
    });
  const restore = () =>
    run("restore", async () => {
      setAsked(true);
      const { text, passphrase: saved } = await fetchDriveBackup();
      await onRestore(text, saved);
    });
  const connect = (withPassphrase: string | null) =>
    run("connect", async () => {
      setAsked(false);
      await connectDrive(withPassphrase);
      setPassphrase("");
    });

  const ready = passphrase.length >= DRIVE_PASSPHRASE_MIN;

  return (
    <View className="gap-item">
      <Text accessibilityRole="header" className="text-[22px] font-bold leading-[28px] text-foreground">
        Back up to Google Drive
      </Text>
      <Text className="text-[15px] leading-[20px] text-muted-foreground">
        Once a day, when something has changed, Paisa saves a locked backup to a "Paisa Backups" folder in your own Google Drive. Paisa can see only the files it puts there.
      </Text>

      {!driveAvailable ? (
        <Text className="text-[15px] leading-[20px] text-muted-foreground">
          {driveConfigured ? "Google Drive backup is available in the installed app." : "Google Drive backup is not switched on in this version yet."}
        </Text>
      ) : drive === null ? (
        <>
          {legacyPaused ? (
            <Text className="text-[15px] leading-[20px] text-foreground">
              An older Google Drive backup connection is paused to keep accounts separate. Reconnect Drive to use it with this account.
            </Text>
          ) : null}
          <Field label="Passphrase for Drive backups">
            <Input value={passphrase} onChangeText={setPassphrase} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="At least 6 characters" accessibilityLabel="Passphrase for Drive backups" className="min-h-[52px] text-[17px]" />
          </Field>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            You'll need this passphrase to restore on a new phone. Paisa cannot recover it. If you already have a backup in Drive, enter the passphrase you chose for it.
          </Text>
          <GoogleButton onPress={() => connect(passphrase)} disabled={!ready || busy !== null} busy={busy === "connect"} />
        </>
      ) : (
        <>
          {drive.email ? (
            <Text raw className="text-[15px] leading-[20px] text-foreground">
              {drive.email}
            </Text>
          ) : null}
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            {drive.lastAt ? `Last saved to Drive: ${shortDate(drive.lastAt.slice(0, 10))}` : "Nothing saved to Drive from this phone yet."}
          </Text>
          {drive.problem && !error ? <Text className="text-[15px] leading-[20px] text-destructive">{driveMessage(drive.problem)}</Text> : null}
          {drive.problem === "signed-out" ? <GoogleButton onPress={() => connect(null)} disabled={busy !== null} busy={busy === "connect"} /> : null}
          {drive.deciding ? (
            <Text className="text-[15px] leading-[20px] text-foreground">
              {hasBook ? "A backup is already in this Drive. Restore it, or back up now to replace it with what is on this phone." : "A backup is already in this Drive. Restore it to carry on where you left off."}
            </Text>
          ) : null}
          {hasBook ? (
            <Button onPress={backUp} disabled={busy !== null} className="min-h-[52px]">
              {busy === "backup" ? "Saving to Drive…" : "Back up to Drive now"}
            </Button>
          ) : null}
          <Button variant="tinted" onPress={restore} disabled={busy !== null} className="min-h-[52px]">
            {busy === "restore" ? "Reading…" : "Restore from Drive"}
          </Button>
          <Button variant="ghost" onPress={() => setAskOff(true)} disabled={busy !== null} className="min-h-[44px]">
            Turn off Drive backup
          </Button>
        </>
      )}
      {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}

      <Sheet open={drive?.deciding === true && !asked} onClose={() => setAsked(true)} title="A backup is already in your Drive">
        <Text className="text-[17px] leading-[22px] text-foreground">
          {drive?.foundAt ? `It was saved on ${shortDate(drive.foundAt.slice(0, 10))}.` : ""}
        </Text>
        <Text className="text-[15px] leading-[20px] text-muted-foreground">
          {hasBook ? "Restore it to this phone, or keep what is on this phone. Keeping what is here replaces the backup in Drive." : "Restore it to carry on where you left off."}
        </Text>
        <Button onPress={restore} disabled={busy !== null} className="min-h-[52px]">
          {busy === "restore" ? "Reading…" : "Restore it to this phone"}
        </Button>
        {hasBook ? (
          <Button variant="tinted" onPress={backUp} disabled={busy !== null} className="min-h-[52px]">
            Keep what is on this phone
          </Button>
        ) : null}
      </Sheet>

      <Sheet open={askOff} onClose={() => setAskOff(false)} title="Turn off Drive backup?">
        <Text className="text-[17px] leading-[22px] text-foreground">
          Paisa stops saving to Google Drive and forgets the sign-in on this phone. The backup already in your Drive stays there until you delete it.
        </Text>
        <Button
          onPress={() => {
            setAskOff(false);
            void disconnectDrive();
            toast.show({ message: "Drive backup turned off" });
          }}
          className="min-h-[52px]"
        >
          Turn off
        </Button>
        <Button variant="ghost" onPress={() => setAskOff(false)} className="min-h-[44px]">
          Cancel
        </Button>
      </Sheet>
    </View>
  );
}
