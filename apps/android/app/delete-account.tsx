import { router } from "expo-router";
import * as Linking from "expo-linking";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmailCodeSignIn, ProviderGoogleButton, ReauthButton } from "@/components/paisa/AuthMethods";
import { ConfirmSheet, Field, useMoney } from "@/components/paisa/kit";
import { OfflineBanner } from "@/components/paisa/remote";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { canExport, exportTextFile } from "@/lib/device/files";
import { removeReceiptFiles } from "@/lib/device/receipts";
import { readable } from "@/lib/layout";
import { expensesCsv } from "@/lib/paisa/backup/csv";
import * as svc from "@/lib/paisa/services";
import { currentBookOwner, deleteOwnerBook, useDb } from "@/lib/paisa/store";
import { todayIso } from "@/lib/paisa/utils/date";
import { endSession, updateSessionUser, useSession } from "@/lib/session";
import { api, messageOf } from "@/services/api";
import { clerkConfigured, INVITE_BASE_URL } from "@/services/config";

/** Deleting the account, or with no account, everything on this phone. It warns and explains, and never blocks. */
export default function DeleteAccount() {
  const db = useDb();
  const session = useSession();
  const insets = useSafeAreaInsets();
  const money = useMoney();
  const totals = svc.totalsForMe(db);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [serverDeletedFor, setServerDeletedFor] = useState<string | null>(null);
  const [confirmLegacy, setConfirmLegacy] = useState<string | null>(null);
  const [showRecoverySignIn, setShowRecoverySignIn] = useState(false);
  const withPassword = session?.user.provider === "email";
  const deleteUrl = `${INVITE_BASE_URL}/delete-account`;

  const clearLocalOwner = async (owner: string) => {
    const result = await deleteOwnerBook(owner);
    if (!result.ok) {
      setError("Your account is gone, but local records on this phone could not be cleared yet. Retry cleanup.");
      setBusy(false);
      return false;
    }
    if (result.removableReceipts.length > 0) removeReceiptFiles(result.removableReceipts);
    await endSession({ skipBookSwitch: true });
    router.replace("/onboarding");
    return true;
  };

  const wipePhone = async () => {
    const targetOwner = currentBookOwner();
    await clearLocalOwner(targetOwner);
  };

  const exportFirst = async () => {
    setExportNote(null);
    try {
      const csv = session ? await api.exportMyData() : expensesCsv(db);
      await exportTextFile(`paisa-export-${todayIso()}.csv`, csv, "text/csv");
    } catch (e) {
      setExportNote(session ? messageOf(e) : "The file could not be made. Try again.");
    }
  };

  /** Asks again who it is, then deletes on the server, and only then clears this phone. */
  const deleteAccount = async (proof: { password: string } | { clerkToken: string }) => {
    const targetOwner = session?.user.id ?? currentBookOwner();
    setBusy(true);
    setError(null);
    if (serverDeletedFor === targetOwner) {
      await clearLocalOwner(targetOwner);
      return;
    }
    try {
      const reauthToken = await api.reauthenticate(proof);
      await api.deleteMe(reauthToken);
      setServerDeletedFor(targetOwner);
      await clearLocalOwner(targetOwner);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const linkAndVerifyIdentity = async (token: string) => {
    if (!session) return;
    setError(null);
    setBusy(true);
    try {
      const exchanged = await api.signInWithClerk({ token, termsAccepted: Boolean(session.user.termsAcceptedAt) });
      if (exchanged.user.id !== session.user.id) {
        setError("That sign-in belongs to a different account. Nothing was deleted.");
        return;
      }
      await updateSessionUser(exchanged.user);
      setConfirmLegacy(token);
      setShowRecoverySignIn(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  const body = "text-[15px] leading-[22px] text-foreground";
  const heading = "text-[17px] font-semibold leading-[22px] text-foreground";
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...readable, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}>
        <OfflineBanner />
        <View className="gap-inset px-margin">
          {totals.owedToMe > 0 || totals.iOwe > 0 ? (
            <View className="gap-stack rounded-control border border-border bg-card px-inset py-item">
              <Text className={heading}>You still have open balances</Text>
              <Text className={body}>
                {`${totals.owedToMe > 0 ? `You are owed ${money(totals.owedToMe)}. ` : ""}${totals.iOwe > 0 ? `You owe ${money(totals.iOwe)}. ` : ""}Deleting does not settle these. You can still go ahead.`}
              </Text>
            </View>
          ) : null}

          <View className="gap-stack">
            <Text className={heading}>Deleted for good</Text>
            <Text className={body}>
              {session
                ? "Your name, email, @username and UPI ID. Your personal expenses. Any voice clips and bill photos. Your friends list and invites. Everything saved on this phone."
                : "You have no account, so nothing is on a server. Everything saved on this phone is erased: people, groups, expenses, payments, budgets and bill photos."}
            </Text>
          </View>
          {session && serverDeletedFor ? (
            <View className="gap-stack">
              <Text className={heading}>Finish clearing this phone</Text>
              <Text className={body}>Your account has already been deleted on the server. Retry clearing its saved copy on this phone.</Text>
              <Button className="min-h-[52px] bg-destructive" disabled={busy} onPress={() => { setBusy(true); void clearLocalOwner(serverDeletedFor); }}>
                {busy ? "Clearing…" : "Retry local cleanup"}
              </Button>
              {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
            </View>
          ) : session ? (
            <View className="gap-stack">
              <Text className={heading}>Kept, without your name</Text>
              <Text className={body}>Expenses and payments in groups you shared stay for the other people in them, because they are their records too. Your part is shown as "Deleted user".</Text>
            </View>
          ) : null}

          <View className="gap-stack">
            <Text className={heading}>Keep a copy first?</Text>
            <Button variant="tinted" className={canExport ? "min-h-[52px]" : "min-h-[52px] opacity-40"} disabled={!canExport} onPress={exportFirst}>
              Export my data (CSV)
            </Button>
            {exportNote ? <Text className="text-[13px] leading-[18px] text-destructive">{exportNote}</Text> : null}
          </View>

          {session && serverDeletedFor ? (
            <View className="gap-stack">
              <Text className={heading}>Finish clearing this phone</Text>
              <Text className={body}>Your account has already been deleted on the server. Retry clearing its saved copy on this phone.</Text>
              <Button className="min-h-[52px] bg-destructive" disabled={busy} onPress={() => { setBusy(true); void clearLocalOwner(serverDeletedFor); }}>
                {busy ? "Clearing…" : "Retry local cleanup"}
              </Button>
              {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
            </View>
          ) : session ? (
            <View className="gap-stack">
              <Text className={heading}>Confirm it's you</Text>
              {withPassword ? (
                <>
                  <Field label="Your password" error={error}>
                    <Input value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" textContentType="password" accessibilityLabel="Your password" className="min-h-[52px] text-[17px]" />
                  </Field>
                  <Button className={busy || !password ? "min-h-[52px] bg-destructive opacity-40" : "min-h-[52px] bg-destructive active:bg-destructive/90"} disabled={busy || !password} onPress={() => void deleteAccount({ password })}>
                    {busy ? "Deleting…" : "Delete account and all data"}
                  </Button>
                </>
              ) : confirmLegacy ? (
                <>
                  <Text className={body}>Identity confirmed. Tap below to permanently delete this account and all saved data.</Text>
                  <Button className="min-h-[52px] bg-destructive active:bg-destructive/90" disabled={busy} onPress={() => void deleteAccount({ clerkToken: confirmLegacy })}>
                    {busy ? "Deleting…" : "Confirm and delete"}
                  </Button>
                  {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
                </>
              ) : session.user.clerkId && clerkConfigured && !showRecoverySignIn ? (
                <>
                  <Text className={body}>Confirm once more, and your account is deleted straight after.</Text>
                  <ReauthButton
                    expectedProviderId={session.user.clerkId}
                    disabled={busy}
                    onToken={(token) => void deleteAccount({ clerkToken: token })}
                    onError={setError}
                    onNeedSignIn={() => setShowRecoverySignIn(true)}
                  />
                  {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
                </>
              ) : clerkConfigured ? (
                <>
                  <Text className={body}>
                    Confirm your identity with Google or an email code for {session.user.email ?? "this account"}. Nothing is deleted until you confirm afterwards.
                  </Text>
                  <ProviderGoogleButton agreed modeUp={false} disabled={busy} onToken={(token) => void linkAndVerifyIdentity(token)} onError={setError} />
                  <EmailCodeSignIn email={session.user.email ?? ""} agreed modeUp={false} disabled={busy} onToken={(token) => void linkAndVerifyIdentity(token)} onError={setError} />
                  <Button variant="ghost" className="min-h-[44px]" onPress={() => void Linking.openURL(deleteUrl)}>
                    Request deletion on the website
                  </Button>
                  {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
                </>
              ) : (
                <>
                  <Text className={body}>
                    Confirming this sign-in is not available in this build. You can request deletion on the website instead.
                  </Text>
                  <Button variant="tinted" className="min-h-[52px]" onPress={() => void Linking.openURL(deleteUrl)}>
                    Request deletion on the website
                  </Button>
                  {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
                </>
              )}
              <Text className="text-[13px] leading-[18px] text-muted-foreground">This cannot be undone.</Text>
            </View>
          ) : (
            <Button className="min-h-[52px] bg-destructive active:bg-destructive/90" onPress={() => setConfirming(true)}>
              Erase everything on this phone
            </Button>
          )}
          <Button variant="ghost" className="min-h-[44px]" onPress={() => router.back()}>
            Cancel
          </Button>
        </View>
      </ScrollView>
      <ConfirmSheet
        open={confirming}
        title="Erase everything?"
        message="Every person, group, expense and payment on this phone is erased. This cannot be undone."
        confirmLabel="Erase everything"
        onClose={() => setConfirming(false)}
        onConfirm={() => void wipePhone()}
      />
    </KeyboardAvoidingView>
  );
}
