import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SegmentedControl, Toggle } from "@/components/native";
import { ClerkEmailCode, ClerkGoogleButton } from "@/components/paisa/ClerkSignIn";
import { GoogleButton } from "@/components/paisa/GoogleButton";
import { Field } from "@/components/paisa/kit";
import { DemoNote, OfflineBanner } from "@/components/paisa/remote";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { googleIdToken, googleSignInReady } from "@/lib/device/googleSignIn";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import * as svc from "@/lib/paisa/services";
import { currentBookOwner, GUEST_OWNER, hasCurrentBookRecords, storedBookExists, useDb } from "@/lib/paisa/store";
import { startSession, type BookMode } from "@/lib/session";
import { refreshFromServer, runSync } from "@/lib/sync";
import { api, messageOf, type Session } from "@/services/api";
import { clerkConfigured, isValidEmail, MIN_PASSWORD } from "@/services/config";

type Mode = "in" | "up";
const MODES: { label: string; value: Mode }[] = [
  { label: "Sign in", value: "in" },
  { label: "Create account", value: "up" },
];

export default function SignIn() {
  const { next } = useLocalSearchParams<{ next?: string }>();
  const insets = useSafeAreaInsets();
  const db = useDb();
  const [mode, setMode] = useState<Mode>("in");
  const [name, setName] = useState(svc.me(db)?.name ?? "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"email" | "google" | "reset" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  /** A signed-in account is waiting on the choice about the records already on this phone. */
  const [pending, setPending] = useState<Session | null>(null);

  const complete = async (session: Session, mode: BookMode) => {
    await startSession(session, mode);
    success();
    void runSync();
    void refreshFromServer();
    // Back to where sign-in was asked for; an invite link carries on to its own screen.
    if (next) router.replace(next as never);
    else if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  const finish = async (session: Session) => {
    // Records on this phone under no account are never silently handed to the account signing in:
    // the person chooses, and both books are kept either way.
    if (currentBookOwner() === GUEST_OWNER && currentBookOwner() !== session.user.id && hasCurrentBookRecords()) {
      setPending(session);
      return;
    }
    await complete(session, "switch");
  };

  const withEmail = async () => {
    setError(null);
    if (!isValidEmail(email)) return setError("Enter your email address, like name@example.com");
    if (password.length < MIN_PASSWORD) return setError(`A password needs at least ${MIN_PASSWORD} characters`);
    if (mode === "up" && !name.trim()) return setError("Enter your name");
    if (mode === "up" && !agreed) return setError("Accept the Terms and Privacy Policy to create an account");
    setBusy("email");
    try {
      await finish(mode === "up" ? await api.signUpWithEmail({ email, password, displayName: name, termsAccepted: agreed }) : await api.signInWithEmail({ email, password }));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  };

  const forgot = async () => {
    setError(null);
    setNotice(null);
    if (!isValidEmail(email)) return setError("Enter your email address first, then tap Forgot password");
    setBusy("reset");
    try {
      await api.requestPasswordReset(email);
      // The same words whether or not the address has an account, so nobody can test addresses here.
      setNotice("If an account uses this email, a link to choose a new password is on its way. It works for 30 minutes.");
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  };

  /** A Clerk session token (email code or Google through Clerk) exchanged for a Paisa session. */
  const withClerkToken = async (token: string) => {
    setError(null);
    setBusy("google");
    try {
      await finish(await api.signInWithClerk({ token, termsAccepted: agreed }));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  };

  const withGoogle = async () => {
    setError(null);
    if (mode === "up" && !agreed) return setError("Accept the Terms and Privacy Policy to create an account");
    setBusy("google");
    try {
      const idToken = await googleIdToken();
      if (idToken) await finish(await api.signInWithGoogle({ idToken, termsAccepted: agreed }));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...readable, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}>
        <OfflineBanner />
        <View className="gap-stack px-margin">
          <Text accessibilityRole="header" className="text-[28px] font-bold leading-[34px] tracking-tight text-foreground">
            {mode === "up" ? "Create your account" : "Welcome back"}
          </Text>
          <Text className="text-[17px] leading-[22px] text-muted-foreground">
            An account lets you add friends, send invites and keep your records on the server as well as on this phone.
          </Text>
        </View>
        <View className="gap-inset px-margin">
          {pending ? (
            <View className="gap-stack">
              <Text accessibilityRole="header" className="text-[22px] font-bold leading-[28px] text-foreground">
                Use the records on this phone?
              </Text>
              <Text className="text-[17px] leading-[22px] text-foreground">
                {storedBookExists(pending.user.id)
                  ? "This account already has a book saved on this phone. Opening it keeps the records made without an account separate, ready for whoever they belong to."
                  : "This phone holds records made without an account. They can become this account's records, or stay separate while this account starts fresh."}
              </Text>
              {storedBookExists(pending.user.id) ? (
                <>
                  <Button className="min-h-[52px]" onPress={() => void complete(pending, "switch")}>
                    Open this account's records
                  </Button>
                  <Button variant="tinted" className="min-h-[52px]" onPress={() => void complete(pending, "swapGuest")}>
                    Use this phone's records instead
                  </Button>
                </>
              ) : (
                <>
                  <Button className="min-h-[52px]" onPress={() => void complete(pending, "attachGuest")}>
                    Use these records for this account
                  </Button>
                  <Button variant="tinted" className="min-h-[52px]" onPress={() => void complete(pending, "switch")}>
                    Start fresh for this account
                  </Button>
                </>
              )}
              <Button variant="ghost" className="min-h-[44px]" onPress={() => setPending(null)}>
                Cancel
              </Button>
              <Text className="text-[13px] leading-[18px] text-muted-foreground">Either way, nothing is deleted. The other book opens again when its owner signs in.</Text>
            </View>
          ) : (
            <>
          <DemoNote>Demo mode: no server is connected yet. Any email and password will work, and nothing leaves this phone.</DemoNote>
          {clerkConfigured ? (
            <ClerkGoogleButton agreed={agreed} modeUp={mode === "up"} disabled={busy === "email"} onToken={(token) => void withClerkToken(token)} onError={setError} />
          ) : (
            <>
              <GoogleButton onPress={withGoogle} busy={busy === "google"} disabled={!googleSignInReady || busy === "email"} />
              {!googleSignInReady ? <Text className="text-[13px] leading-[18px] text-muted-foreground">Google sign-in is not switched on in this version of the app yet. Use your email instead.</Text> : null}
            </>
          )}
          <SegmentedControl options={MODES} value={mode} onChange={(value) => { setMode(value); setError(null); setNotice(null); }} />
          {mode === "up" ? (
            <Field label="Your name">
              <Input value={name} onChangeText={setName} placeholder="Your name" autoCapitalize="words" autoComplete="name" textContentType="name" className="min-h-[52px] text-[17px]" />
            </Field>
          ) : null}
          {mode === "up" ? (
            <>
              <Toggle label="I agree to the Terms and Privacy Policy" detail="Required to create an account" value={agreed} onChange={setAgreed} />
              <View className="flex-row gap-inset">
                <Button variant="ghost" className="min-h-[44px] flex-1" onPress={() => router.push("/privacy")}>
                  Privacy Policy
                </Button>
                <Button variant="ghost" className="min-h-[44px] flex-1" onPress={() => router.push("/terms")}>
                  Terms
                </Button>
              </View>
            </>
          ) : null}
          <Field label="Email">
            <Input value={email} onChangeText={setEmail} placeholder="name@example.com" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" inputMode="email" autoComplete="email" textContentType="emailAddress" accessibilityLabel="Email" className="min-h-[52px] text-[17px]" />
          </Field>
          <Field label="Password" error={error}>
            <Input
              value={password}
              onChangeText={setPassword}
              placeholder={`At least ${MIN_PASSWORD} characters`}
              secureTextEntry
              autoCapitalize="none"
              autoComplete={mode === "up" ? "new-password" : "current-password"}
              textContentType={mode === "up" ? "newPassword" : "password"}
              returnKeyType="go"
              onSubmitEditing={withEmail}
              accessibilityLabel="Password"
              className="min-h-[52px] text-[17px]"
            />
          </Field>
          <Button onPress={withEmail} disabled={busy !== null} className={busy ? "min-h-[52px] opacity-40" : "min-h-[52px]"}>
            {busy === "email" ? "One moment…" : mode === "up" ? "Create account" : "Sign in"}
          </Button>
          {mode === "in" ? (
            <Button variant="ghost" onPress={forgot} disabled={busy !== null} className="min-h-[44px]">
              {busy === "reset" ? "One moment…" : "Forgot password?"}
            </Button>
          ) : null}
          {clerkConfigured ? (
            <ClerkEmailCode email={email} agreed={agreed} modeUp={mode === "up"} disabled={busy !== null} onToken={(token) => void withClerkToken(token)} onError={setError} />
          ) : null}
          {notice ? (
            <Text accessibilityRole="alert" className="text-[15px] leading-[20px] text-foreground">
              {notice}
            </Text>
          ) : null}
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Paisa keeps working on this phone without an account. You can sign in later from Settings.</Text>
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
