import AsyncStorage from "@react-native-async-storage/async-storage";
import { ClerkProvider, useAuth, useSignIn, useSignUp, useSSO, useUser, type TokenCache } from "@clerk/clerk-expo";
import * as Linking from "expo-linking";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { SecureStore } from "@/lib/device/modules";
import { createAttemptGate, shouldClearProviderSession } from "@/lib/paisa/authFlow";
import { setSignInPending, useSession, useSignInPending } from "@/lib/session";
import { CLERK_PUBLISHABLE_KEY, clerkConfigured, isValidEmail } from "@/services/config";

import { GoogleButton } from "./GoogleButton";

// Clerk is an optional second way to prove who you are (email code, Google, or password there).
// The app only talks to the Paisa server: a Clerk session token is exchanged at POST /auth/clerk
// for the usual Paisa session. Until a publishable key is set at build time, none of this renders.
// The UI never names Clerk — it is just a provider behind the scenes.

const tokenCache: TokenCache = {
  getToken: async (key) => {
    try {
      return SecureStore ? await SecureStore.getItemAsync(key) : await AsyncStorage.getItem(key);
    } catch {
      return null;
    }
  },
  saveToken: async (key, value) => {
    try {
      if (SecureStore) await SecureStore.setItemAsync(key, value);
      else await AsyncStorage.setItem(key, value);
    } catch {
      // A session that cannot be kept is re-made at the next sign-in.
    }
  },
  clearToken: (key) => {
    void (SecureStore ? SecureStore.deleteItemAsync(key) : AsyncStorage.removeItem(key)).catch(() => {});
  },
};

/** A Clerk session left signed in on a shared phone must not outlive the Paisa sign-out or linger outside an active sign-in. */
function ProviderSessionSync() {
  const { user, isLoaded } = useUser();
  const { signOut } = useAuth();
  const session = useSession();
  const signInPending = useSignInPending();
  useEffect(() => {
    if (!shouldClearProviderSession({
      providerLoaded: isLoaded,
      providerSignedIn: Boolean(user),
      hasPaisaSession: session !== null,
      signInPending,
    })) return;
    void signOut().catch(() => {});
  }, [isLoaded, user, session, signInPending, signOut]);
  return null;
}

/** Mounts the provider only when a publishable key was set at build time; otherwise the app is exactly as before. */
export function ProviderGate({ children }: { children: ReactNode }) {
  if (!clerkConfigured) return <>{children}</>;
  return (
    <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY} tokenCache={tokenCache}>
      <ProviderSessionSync />
      {children}
    </ClerkProvider>
  );
}

const providerMessage = (error: unknown, fallback: string): string => {
  const first = (error as { errors?: { longMessage?: string; message?: string }[] } | null)?.errors?.[0];
  return first?.longMessage ?? first?.message ?? fallback;
};

interface AuthFlowProps {
  agreed: boolean;
  modeUp: boolean;
  disabled?: boolean;
  onToken: (token: string) => boolean | void | Promise<boolean | void>;
  onError: (message: string | null) => void;
}

/** "Email me a sign-in code": sends a one-time code to the address above; works for both sign-in and new sign-up. */
export function EmailCodeSignIn({ agreed, modeUp, disabled, onToken, onError, email }: AuthFlowProps & { email: string }) {
  const { signIn, isLoaded: signInLoaded, setActive: setSignInActive } = useSignIn();
  const { signUp, isLoaded: signUpLoaded, setActive: setSignUpActive } = useSignUp();
  const { getToken } = useAuth();
  const [flow, setFlow] = useState<"in" | "up" | null>(null);
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [emailAddressId, setEmailAddressId] = useState<string | null>(null);
  const gateRef = useRef(createAttemptGate());
  const isLoaded = signInLoaded && signUpLoaded;

  useEffect(() => {
    const gate = gateRef.current;
    return () => {
      gate.cancel();
    };
  }, []);

  const startSignUp = async (identifier: string) => {
    if (!signUp) throw new Error("Sign-up is still loading. Try again in a moment.");
    await signUp.create({ emailAddress: identifier });
    await signUp.prepareEmailAddressVerification({ strategy: "email_code" });
    setFlow("up");
    setEmailAddressId(null);
    setSentTo(identifier);
  };

  const send = async () => {
    if (modeUp && !agreed) return onError("Accept the Terms and Privacy Policy to create an account");
    const identifier = email.trim();
    if (!isValidEmail(identifier)) return onError("Enter your email address first, then tap Email me a sign-in code");
    onError(null);
    if (!signIn || !signUp) return onError("Sign-in is still loading. Try again in a moment.");
    setBusy(true);
    try {
      if (flow === "up" && identifier === sentTo) {
        await signUp.prepareEmailAddressVerification({ strategy: "email_code" });
      } else if (flow === "in" && emailAddressId && identifier === sentTo) {
        await signIn.prepareFirstFactor({ strategy: "email_code", emailAddressId });
      } else if (modeUp) {
        await startSignUp(identifier);
      } else {
        try {
          const attempt = await signIn.create({ identifier, strategy: "email_code" });
          const factor = attempt.supportedFirstFactors?.find((f) => f.strategy === "email_code") as unknown as { emailAddressId?: string } | undefined;
          setEmailAddressId(factor?.emailAddressId ?? null);
          setFlow("in");
          setSentTo(identifier);
        } catch (err) {
          const codeName = (err as { errors?: { code?: string }[] } | null)?.errors?.[0]?.code;
          if (codeName === "form_identifier_not_found") {
            if (!agreed) {
              onError("No account uses that email yet. Switch to Create account and accept the Terms to sign up.");
              return;
            }
            await startSignUp(identifier);
          } else {
            throw err;
          }
        }
      }
    } catch (e) {
      onError(providerMessage(e, "That code could not be sent. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    onError(null);
    if (flow === "up" && !agreed) {
      onError("Accept the Terms and Privacy Policy to create an account");
      return;
    }
    if (!code.trim()) return onError("Enter the code from your email");
    const activate = flow === "up" ? setSignUpActive : setSignInActive;
    if (!activate || !signIn || !signUp) return onError("Sign-in is still loading. Try again in a moment.");
    const attemptId = gateRef.current.begin();
    if (attemptId === null) return;
    setBusy(true);
    setSignInPending(true);
    let keepPending = false;
    try {
      const attempt = flow === "up"
        ? await signUp.attemptEmailAddressVerification({ code: code.trim() })
        : await signIn.attemptFirstFactor({ strategy: "email_code", code: code.trim() });
      if (!gateRef.current.isActive(attemptId)) return;
      if (attempt.status !== "complete") {
        onError("That code did not sign you in. Check it and try again.");
        return;
      }
      await activate({ session: attempt.createdSessionId });
      if (!gateRef.current.isActive(attemptId)) return;
      const token = await getToken();
      if (!gateRef.current.isActive(attemptId)) return;
      if (!token) {
        onError("Sign-in did not finish. Try again.");
        return;
      }
      keepPending = (await onToken(token)) === true;
    } catch (e) {
      if (gateRef.current.isActive(attemptId)) {
        onError(providerMessage(e, "That code did not sign you in. Check it and try again."));
      }
    } finally {
      if (gateRef.current.finish(attemptId)) {
        setBusy(false);
        if (!keepPending) setSignInPending(false);
      } else if (!keepPending) {
        setSignInPending(false);
      }
    }
  };

  if (flow === null) {
    return (
      <Button variant="tinted" className="min-h-[52px]" disabled={disabled || busy || !isLoaded} onPress={() => void send()}>
        {busy ? "Sending…" : "Email me a sign-in code"}
      </Button>
    );
  }
  return (
    <View className="gap-stack">
      <Text className="text-[15px] leading-[20px] text-foreground">Enter the code sent to {sentTo}.</Text>
      <Input
        value={code}
        onChangeText={setCode}
        placeholder="Code from your email"
        keyboardType="number-pad"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        accessibilityLabel="Email sign-in code"
        className="min-h-[52px] text-[17px]"
      />
      <Button className="min-h-[52px]" disabled={disabled || busy} onPress={() => void verify()}>
        {busy ? "Checking…" : "Verify code"}
      </Button>
      <Button variant="ghost" className="min-h-[44px]" disabled={disabled || busy} onPress={() => void send()}>
        Send a new code
      </Button>
    </View>
  );
}

/** Google through the provider: the same button, with the provider's browser flow behind it. */
export function ProviderGoogleButton({ agreed, modeUp, disabled, onToken, onError }: AuthFlowProps) {
  const { startSSOFlow } = useSSO();
  const { setActive } = useSignIn();
  const { getToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const gateRef = useRef(createAttemptGate());

  useEffect(() => {
    const gate = gateRef.current;
    return () => {
      gate.cancel();
    };
  }, []);

  const press = async () => {
    if (modeUp && !agreed) return onError("Accept the Terms and Privacy Policy to create an account");
    onError(null);
    const attemptId = gateRef.current.begin();
    if (attemptId === null) return;
    setBusy(true);
    setSignInPending(true);
    let keepPending = false;
    try {
      const redirectUrl = Linking.createURL("oauth-native-callback");
      const flow = await startSSOFlow({ strategy: "oauth_google", redirectUrl });
      if (!gateRef.current.isActive(attemptId)) return;
      if (!flow.createdSessionId) {
        onError("Google sign-in was cancelled.");
        return;
      }
      const activate = flow.setActive ?? setActive;
      if (!activate) {
        onError("Sign-in did not finish. Try again.");
        return;
      }
      await activate({ session: flow.createdSessionId });
      if (!gateRef.current.isActive(attemptId)) return;
      const token = await getToken();
      if (!gateRef.current.isActive(attemptId)) return;
      if (!token) {
        onError("Sign-in did not finish. Try again.");
        return;
      }
      keepPending = (await onToken(token)) === true;
    } catch (e) {
      if (gateRef.current.isActive(attemptId)) {
        onError(providerMessage(e, "Google sign-in did not work. Try again."));
      }
    } finally {
      if (gateRef.current.finish(attemptId)) {
        setBusy(false);
        if (!keepPending) setSignInPending(false);
      } else if (!keepPending) {
        setSignInPending(false);
      }
    }
  };

  return <GoogleButton onPress={() => void press()} busy={busy} disabled={disabled} />;
}

/** Deletion confirmation: mints a fresh provider token, or shows explicit loading/recovery states. */
export function ReauthButton({
  expectedProviderId,
  disabled,
  onToken,
  onError,
  onNeedSignIn,
}: {
  expectedProviderId?: string | null;
  disabled?: boolean;
  onToken: (token: string) => void;
  onError: (message: string | null) => void;
  onNeedSignIn?: () => void;
}) {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const [busy, setBusy] = useState(false);
  if (!isLoaded) {
    return <Text className="text-[15px] leading-[20px] text-muted-foreground">Checking your sign-in…</Text>;
  }
  if (!isSignedIn || !user) {
    return (
      <View className="gap-stack">
        <Text className="text-[15px] leading-[20px] text-muted-foreground">
          You need to sign in again on this phone to confirm deleting your account.
        </Text>
        {onNeedSignIn ? (
          <Button variant="tinted" className="min-h-[52px]" disabled={disabled} onPress={onNeedSignIn}>
            Sign in again to confirm
          </Button>
        ) : null}
      </View>
    );
  }
  if (expectedProviderId && user.id !== expectedProviderId) {
    return (
      <View className="gap-stack">
        <Text className="text-[15px] leading-[20px] text-destructive">
          The account signed in on this phone is not this account.
        </Text>
        {onNeedSignIn ? (
          <Button variant="tinted" className="min-h-[52px]" disabled={disabled} onPress={onNeedSignIn}>
            Sign in again to confirm
          </Button>
        ) : null}
      </View>
    );
  }
  const press = async () => {
    onError(null);
    setBusy(true);
    try {
      const token = await getToken({ skipCache: true });
      if (!token) onError("Could not confirm it is you. Try again.");
      else onToken(token);
    } catch {
      onError("Could not confirm it is you. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button className={busy || disabled ? "min-h-[52px] bg-destructive opacity-40" : "min-h-[52px] bg-destructive active:bg-destructive/60"} disabled={busy || disabled} onPress={() => void press()}>
      {busy ? "Checking…" : "Confirm and delete"}
    </Button>
  );
}
