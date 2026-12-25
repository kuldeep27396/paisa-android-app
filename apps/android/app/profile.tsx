import { Redirect, router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Field } from "@/components/paisa/kit";
import { OfflineBanner } from "@/components/paisa/remote";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { readable } from "@/lib/layout";
import * as svc from "@/lib/paisa/services";
import { act, useDb } from "@/lib/paisa/store";
import { isValidUpiId } from "@/lib/paisa/upi/upi";
import { endSession, updateSessionUser, useSession } from "@/lib/session";
import { api, messageOf } from "@/services/api";
import { isValidUsername } from "@/services/config";

/** The parts of me other people see: my name, my @username and, if I choose, my UPI ID. */
export default function Profile() {
  const session = useSession();
  const db = useDb();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const me = svc.me(db);
  const [name, setName] = useState(session?.user.displayName ?? me?.name ?? "");
  const [username, setUsername] = useState(session?.user.username ?? "");
  const [upi, setUpi] = useState(session?.user.upiVpa ?? me?.upiId ?? "");
  const [error, setError] = useState<{ field: "name" | "username" | "upi" | "all"; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!session) return <Redirect href="/sign-in" />;

  const save = async () => {
    const handle = username.trim().replace(/^@/, "").toLowerCase();
    const vpa = upi.trim().toLowerCase();
    if (!name.trim()) return setError({ field: "name", message: "Enter your name" });
    if (handle && !isValidUsername(handle)) return setError({ field: "username", message: "Use 3 to 30 letters, numbers or underscores" });
    if (vpa && !isValidUpiId(vpa)) return setError({ field: "upi", message: "A UPI ID looks like name@bank. Check it, or leave it empty." });
    setError(null);
    setBusy(true);
    try {
      const user = await api.updateMe({ displayName: name.trim(), username: handle || null, upiVpa: vpa || null });
      await updateSessionUser(user);
      if (me) act((current) => svc.updatePerson(current, me.id, { name: user.displayName, upiId: user.upiVpa }));
      toast.show({ message: "Profile saved" });
      router.back();
    } catch (e) {
      setError({ field: "all", message: messageOf(e) });
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    await api.signOut().catch(() => {});
    await endSession();
    toast.show({ message: "Signed out. This account's records stay on this phone, kept apart, for when you sign back in." });
    router.back();
  };

  const of = (field: "name" | "username" | "upi") => (error?.field === field ? error.message : null);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...readable, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}>
        <OfflineBanner />
        <View className="gap-inset px-margin">
          {session.user.email ? <Text raw className="text-[15px] leading-[20px] text-muted-foreground">{session.user.email}</Text> : null}
          <Field label="Display name" error={of("name")}>
            <Input value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" accessibilityLabel="Display name" className="min-h-[52px] text-[17px]" />
          </Field>
          <Field label="@username" error={of("username")}>
            <Input value={username} onChangeText={setUsername} placeholder="yourname" autoCapitalize="none" autoCorrect={false} accessibilityLabel="Username" className="min-h-[52px] text-[17px]" />
          </Field>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Friends can find you by typing your @username exactly. Leave it empty to be found only by invite link.</Text>
          <Field label="UPI ID (optional)" error={of("upi")}>
            <Input value={upi} onChangeText={setUpi} placeholder="name@bank" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" accessibilityLabel="UPI ID" className="min-h-[52px] text-[17px]" />
          </Field>
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Your UPI ID is shown only to friends you have accepted and people in your groups, so they can pay you. Nobody else can see it.</Text>
          {error?.field === "all" ? <Text className="text-[15px] leading-[20px] text-destructive">{error.message}</Text> : null}
          <Button className={busy ? "min-h-[52px] opacity-40" : "min-h-[52px]"} disabled={busy} onPress={save}>
            {busy ? "Saving…" : "Save profile"}
          </Button>
          <Button variant="ghost" className="min-h-[44px]" onPress={signOut}>
            Sign out
          </Button>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
