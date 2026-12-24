import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SegmentedControl } from "@/components/native";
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
import { useDb } from "@/lib/paisa/store";
import { startSession } from "@/lib/session";
import { refreshFromServer, runSync } from "@/lib/sync";
import { api, messageOf, type Session } from "@/services/api";
import { isValidEmail, MIN_PASSWORD } from "@/services/config";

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

  const finish = async (session: Session) => {
    await startSession(session);
    success();
    void runSync();
    void refreshFromServer();
    // Back to where sign-in was asked for; an invite link carries on to its own screen.
    if (next) router.replace(next as never);
    else if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  const withEmail = async () => {
    setError(null);
    if (!isValidEmail(email)) return setError("Enter your email address, like name@example.com");
    if (password.length < MIN_PASSWORD) return setError(`A password needs at least ${MIN_PASSWORD} characters`);
    if (mode === "up" && !name.trim()) return setError("Enter your name");
    setBusy("email");
    try {
      await finish(mode === "up" ? await api.signUpWithEmail({ email, password, displayName: name }) : await api.signInWithEmail({ email, password }));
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

  const withGoogle = async () => {
    setError(null);
    setBusy("google");
    try {
      const idToken = await googleIdToken();
      if (idToken) await finish(await api.signInWithGoogle({ idToken }));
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
          <DemoNote>Demo mode: no server is connected yet. Any email and password will work, and nothing leaves this phone.</DemoNote>
          <GoogleButton onPress={withGoogle} busy={busy === "google"} disabled={!googleSignInReady || busy === "email"} />
          {!googleSignInReady ? <Text className="text-[13px] leading-[18px] text-muted-foreground">Google sign-in is not switched on in this version of the app yet. Use your email instead.</Text> : null}
          <SegmentedControl options={MODES} value={mode} onChange={(value) => { setMode(value); setError(null); setNotice(null); }} />
          {mode === "up" ? (
            <Field label="Your name">
              <Input value={name} onChangeText={setName} placeholder="Your name" autoCapitalize="words" autoComplete="name" textContentType="name" className="min-h-[52px] text-[17px]" />
            </Field>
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
          {notice ? (
            <Text accessibilityRole="alert" className="text-[15px] leading-[20px] text-foreground">
              {notice}
            </Text>
          ) : null}
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Paisa keeps working on this phone without an account. You can sign in later from Settings.</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
