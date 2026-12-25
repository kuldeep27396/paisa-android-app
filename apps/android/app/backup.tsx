import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChipStrip } from "@/components/paisa/ChipStrip";
import { CloudBackup } from "@/components/paisa/CloudBackup";
import { DriveBackup } from "@/components/paisa/DriveBackup";
import { Field, Sheet, shortDate } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { noteDriveRestored } from "@/lib/device/drive";
import { canExport, canImport, exportTextFile, pickTextFile, randomBytes } from "@/lib/device/files";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { BackupError, isLockedBackup, readBackup, writeBackup } from "@/lib/paisa/backup/backup";
import { expensesCsv } from "@/lib/paisa/backup/csv";
import type { Db } from "@/lib/paisa/db";
import { importExpenses, markBackedUp, undoImport } from "@/lib/paisa/extras";
import { ImportError, readImport, type ImportRead } from "@/lib/paisa/import/csvImport";
import * as svc from "@/lib/paisa/services";
import { act, actWith, replaceBook, useDb } from "@/lib/paisa/store";
import { nowIso, todayIso } from "@/lib/paisa/utils/date";

const CONFIRM_WORD = "REPLACE";
const said = (error: unknown, fallback: string) => (error instanceof BackupError ? error.message : fallback);

export default function Backup() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState<"backup" | "csv" | "restore" | "import" | null>(null);
  const [sheetRows, setSheetRows] = useState<ImportRead | null>(null);
  const [importGroup, setImportGroup] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [askSaved, setAskSaved] = useState(false);
  // Restore: the chosen file, then (if locked) its passphrase, then the book waiting for the typed confirmation.
  const [lockedFile, setLockedFile] = useState<string | null>(null);
  const [filePassphrase, setFilePassphrase] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<Db | null>(null);
  const [typed, setTyped] = useState("");
  // True while the backup being opened came from Google Drive rather than a file picked by hand.
  const [viaDrive, setViaDrive] = useState(false);

  const saveBackup = async () => {
    setBusy("backup");
    setError(null);
    try {
      const text = await writeBackup(db, { exportedAt: nowIso(), passphrase: passphrase || undefined, randomBytes });
      await exportTextFile(`paisa-backup-${todayIso()}.json`, text, "application/json");
      // The phone does not say whether the file was saved or the share was cancelled, so the person confirms it.
      setAskSaved(true);
    } catch {
      setError("The backup could not be made. Nothing was changed.");
    }
    setBusy(null);
  };

  const saveCsv = async () => {
    setBusy("csv");
    setError(null);
    try {
      await exportTextFile(`paisa-expenses-${todayIso()}.csv`, expensesCsv(db), "text/csv");
    } catch {
      setError("The spreadsheet could not be made.");
    }
    setBusy(null);
  };

  const chooseFile = async () => {
    setBusy("restore");
    setError(null);
    try {
      const text = await pickTextFile();
      if (text !== null) {
        setViaDrive(false);
        if (isLockedBackup(text)) {
          setFilePassphrase("");
          setFileError(null);
          setLockedFile(text);
        } else {
          setTyped("");
          setIncoming(await readBackup(text));
        }
      }
    } catch (e) {
      setError(said(e, "That file could not be read. Nothing was changed."));
    }
    setBusy(null);
  };

  const openLocked = async () => {
    if (!lockedFile) return;
    setBusy("restore");
    setFileError(null);
    try {
      const book = await readBackup(lockedFile, filePassphrase);
      setLockedFile(null);
      offer(book, viaDrive);
    } catch (e) {
      setFileError(said(e, "That file could not be read. Nothing was changed."));
    }
    setBusy(null);
  };

  const apply = (book: Db, fromDrive: boolean) => {
    // The restored book takes this phone's current owner; another install's sync marks never carry over.
    replaceBook(book);
    if (fromDrive) noteDriveRestored();
    setIncoming(null);
    success();
    toast.show({ message: "Backup restored" });
  };

  /** A phone with nothing on it yet restores straight away; otherwise the person confirms what will be replaced. */
  const offer = (book: Db, fromDrive: boolean) => {
    if (fromDrive && svc.expenses(db).length === 0) {
      apply(book, true);
      return;
    }
    setTyped("");
    setIncoming(book);
  };

  const restore = () => {
    if (!incoming || typed.trim().toUpperCase() !== CONFIRM_WORD) return;
    apply(incoming, viaDrive);
  };

  /** The backup from Drive is opened with the saved passphrase; if that does not fit, the person is asked for it. */
  const openFromDrive = async (text: string, saved: string | null) => {
    setViaDrive(true);
    if (!isLockedBackup(text)) {
      offer(await readBackup(text), true);
      return;
    }
    try {
      if (!saved) throw new BackupError("needs-passphrase");
      offer(await readBackup(text, saved), true);
    } catch (e) {
      if (!(e instanceof BackupError) || (e.problem !== "wrong-passphrase" && e.problem !== "needs-passphrase")) throw e;
      setFilePassphrase("");
      setFileError(null);
      setLockedFile(text);
    }
  };

  const openFromCloud = async (text: string) => {
    setViaDrive(false);
    if (isLockedBackup(text)) {
      setFilePassphrase("");
      setFileError(null);
      setLockedFile(text);
    } else {
      setTyped("");
      setIncoming(await readBackup(text));
    }
  };

  const meId = db.settings.meId ?? "";
  const myGroups = svc.activeGroups(db).filter((group) => svc.groupMembers(db, group.id).some((person) => person.id === meId));

  const chooseSheet = async () => {
    setBusy("import");
    setError(null);
    try {
      const text = await pickTextFile();
      if (text !== null) {
        setImportGroup(myGroups.find((g) => g.id === db.settings.defaultGroupId)?.id ?? myGroups.find((g) => svc.groupMembers(db, g.id).length === 1)?.id ?? myGroups[0]?.id ?? "");
        setSheetRows(readImport(text));
      }
    } catch (e) {
      setError(e instanceof ImportError ? e.message : "That file could not be read. Nothing was changed.");
    }
    setBusy(null);
  };

  const addRows = () => {
    if (!sheetRows) return;
    try {
      const { ids, duplicates } = actWith((current) => importExpenses(current, sheetRows.rows, importGroup));
      setSheetRows(null);
      success();
      toast.show({
        message: `${ids.length} ${ids.length === 1 ? "expense" : "expenses"} added${duplicates ? `, ${duplicates} already there` : ""}`,
        action: ids.length ? { label: "Undo", onPress: () => act((current) => undoImport(current, ids)) } : undefined,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Those expenses could not be added.");
      setSheetRows(null);
    }
  };

  const count = svc.expenses(db).length;
  const last = db.settings.lastBackupAt;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...readable, paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 32 }}>
        <View className="gap-item">
          <Text accessibilityRole="header" className="text-[22px] font-bold leading-[28px] text-foreground">
            Back up everything
          </Text>
          <Text className="text-[15px] leading-[20px] text-muted-foreground">
            One file with all your groups, expenses, payments and budgets. You choose where it goes; Paisa keeps no copy of its own.
          </Text>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">{last ? `Last backup: ${shortDate(last.slice(0, 10))}` : "No backup saved from this phone yet."}</Text>
          <Field label="Passphrase (optional)">
            <Input value={passphrase} onChangeText={setPassphrase} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Locks the file" accessibilityLabel="Backup passphrase" className="min-h-[52px] text-[17px]" />
          </Field>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">
            {passphrase
              ? "Keep this passphrase safe. Without it the backup cannot be opened, by you or anyone."
              : "Without a passphrase, anyone who gets this file can read it."}
          </Text>
          <Button onPress={saveBackup} disabled={!canExport || busy !== null} className={canExport ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
            {busy === "backup" ? (passphrase ? "Locking the backup…" : "Preparing…") : "Save a backup"}
          </Button>
        </View>

        <DriveBackup onRestore={openFromDrive} />

        <CloudBackup onRestore={openFromCloud} />

        <View className="gap-item">
          <Text accessibilityRole="header" className="text-[22px] font-bold leading-[28px] text-foreground">
            Export a spreadsheet
          </Text>
          <Text className="text-[15px] leading-[20px] text-muted-foreground">
            {count === 1 ? "Your 1 expense" : `All ${count} expenses`} as a CSV file, with group, payer, category, way to pay and your share.
          </Text>
          <Button variant="tinted" onPress={saveCsv} disabled={!canExport || busy !== null} className={canExport ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
            {busy === "csv" ? "Preparing…" : "Export expenses as CSV"}
          </Button>
        </View>

        <View className="gap-item">
          <Text accessibilityRole="header" className="text-[22px] font-bold leading-[28px] text-foreground">
            Restore from a backup
          </Text>
          <Text className="text-[15px] leading-[20px] text-muted-foreground">
            Replaces everything on this phone with what is in the backup file. You'll be asked to confirm first.
          </Text>
          <Button variant="tinted" onPress={chooseFile} disabled={!canImport || busy !== null} className={canImport ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
            {busy === "restore" && !lockedFile ? "Reading…" : "Choose a backup file"}
          </Button>
        </View>

        <View className="gap-item">
          <Text accessibilityRole="header" className="text-[22px] font-bold leading-[28px] text-foreground">
            Bring in a spreadsheet
          </Text>
          <Text className="text-[15px] leading-[20px] text-muted-foreground">
            Add old expenses from a CSV file. The first line needs a Date and an Amount column; Description, Category and Note are used when present. You'll see what was found before anything is added.
          </Text>
          <Button variant="tinted" onPress={chooseSheet} disabled={!canImport || busy !== null} className={canImport ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
            {busy === "import" ? "Reading…" : "Choose a CSV file"}
          </Button>
        </View>

        {!canExport || !canImport ? (
          <Text className="text-[15px] leading-[20px] text-muted-foreground">Saving and choosing files is available in the installed app.</Text>
        ) : null}
        {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
      </ScrollView>

      <Sheet open={askSaved} onClose={() => setAskSaved(false)} title="Did you save the backup?">
        <Text className="text-[17px] leading-[22px] text-foreground">Paisa can't see where the file went. Say yes only if you saved it or sent it somewhere safe.</Text>
        <Button
          onPress={() => {
            act((current) => markBackedUp(current, nowIso()));
            setAskSaved(false);
            toast.show({ message: "Backup noted" });
          }}
          className="min-h-[52px]"
        >
          Yes, I saved it
        </Button>
        <Button variant="tinted" onPress={() => setAskSaved(false)} className="min-h-[52px]">
          Not yet
        </Button>
      </Sheet>

      <Sheet open={lockedFile !== null} onClose={() => setLockedFile(null)} title="This backup is locked">
        <Field label="Passphrase" error={fileError}>
          <Input value={filePassphrase} onChangeText={setFilePassphrase} secureTextEntry autoCapitalize="none" autoCorrect={false} autoFocus accessibilityLabel="Passphrase for this backup" className="min-h-[52px] text-[17px]" />
        </Field>
        <Button onPress={openLocked} disabled={!filePassphrase || busy !== null} className={filePassphrase ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
          {busy === "restore" ? "Opening…" : "Open backup"}
        </Button>
      </Sheet>

      <Sheet open={sheetRows !== null} onClose={() => setSheetRows(null)} title="Add these expenses?">
        {sheetRows ? (
          <>
            <Text className="text-[17px] leading-[22px] text-foreground">
              {`${sheetRows.rows.length} ${sheetRows.rows.length === 1 ? "expense" : "expenses"} found${sheetRows.skipped.length ? `, ${sheetRows.skipped.length} ${sheetRows.skipped.length === 1 ? "line" : "lines"} left out` : ""}.`}
            </Text>
            {sheetRows.skipped.slice(0, 3).map((skip) => (
              <Text key={skip.line} className="text-[13px] leading-[18px] text-muted-foreground">{`Line ${skip.line}: ${skip.reason}`}</Text>
            ))}
            <Text className="text-[13px] leading-[18px] text-muted-foreground">Each one is added as your own expense, paid by you. Ones already in the group are skipped.</Text>
            {myGroups.length > 1 ? (
              <Field label="Add to">
                <ChipStrip items={myGroups} idOf={(g) => g.id} labelOf={(g) => `${g.emoji ?? ""} ${g.name}`.trim()} selectedId={importGroup} onSelect={setImportGroup} />
              </Field>
            ) : null}
            <Button onPress={addRows} disabled={sheetRows.rows.length === 0 || !importGroup} className={sheetRows.rows.length ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
              {`Add ${sheetRows.rows.length} ${sheetRows.rows.length === 1 ? "expense" : "expenses"}`}
            </Button>
            <Button variant="ghost" onPress={() => setSheetRows(null)} className="min-h-[44px]">
              Cancel
            </Button>
          </>
        ) : null}
      </Sheet>

      <Sheet open={incoming !== null} onClose={() => setIncoming(null)} title="Replace everything?">
        <Text className="text-[17px] leading-[22px] text-foreground">
          {incoming
            ? `This backup holds ${incoming.expenses.filter((e) => !e.deletedAt).length} expenses in ${incoming.groups.filter((g) => !g.deletedAt).length} groups. Restoring it removes the ${count} expenses on this phone now. This cannot be undone.`
            : ""}
        </Text>
        <Field label={`Type ${CONFIRM_WORD} to confirm`}>
          <Input value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} accessibilityLabel={`Type ${CONFIRM_WORD} to confirm`} className="min-h-[52px] text-[17px]" />
        </Field>
        <Button onPress={restore} disabled={typed.trim().toUpperCase() !== CONFIRM_WORD} className={typed.trim().toUpperCase() === CONFIRM_WORD ? "min-h-[52px] bg-destructive" : "min-h-[52px] bg-destructive opacity-40"}>
          Replace with this backup
        </Button>
        <Button variant="ghost" onPress={() => setIncoming(null)} className="min-h-[44px]">
          Cancel
        </Button>
      </Sheet>
    </KeyboardAvoidingView>
  );
}
