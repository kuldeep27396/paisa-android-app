import AsyncStorage from "@react-native-async-storage/async-storage";
import { ClerkProvider, useAuth, useSignIn, useSignUp, useSSO, useUser, type TokenCache } from "@clerk/clerk-expo";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { SecureStore } from "@/lib/device/modules";
import { useSession } from "@/lib/session";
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

/** A Clerk session left signed in on a shared phone must not outlive the Paisa sign-out. */
function ProviderSessionSync() {
  const { user, isLoaded } = useUser();
  const { signOut } = useAuth();
  const session = useSession();
  const sessionRef = useRef(session);
  sessionRef.current = session;
  useEffect(() => {
    if (!isLoaded || !user || session) return;
    // Brief grace for the sign-in itself, which sets the provider session a moment before Paisa's.
    const timer = setTimeout(() => {
      if (!sessionRef.current) void signOut().catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [isLoaded, user, session, signOut]);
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
  onToken: (token: string) => void;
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
  const isLoaded = signInLoaded && signUpLoaded;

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
    if (!code.trim()) return onError("Enter the code from your email");
    const activate = flow === "up" ? setSignUpActive : setSignInActive;
    if (!activate || !signIn || !signUp) return onError("Sign-in is still loading. Try again in a moment.");
    setBusy(true);
    try {
      const attempt = flow === "up"
        ? await signUp.attemptEmailAddressVerification({ code: code.trim() })
        : await signIn.attemptFirstFactor({ strategy: "email_code", code: code.trim() });
      if (attempt.status !== "complete") {
        onError("That code did not sign you in. Check it and try again.");
        return;
      }
      await activate({ session: attempt.createdSessionId });
      const token = await getToken();
      if (!token) onError("Sign-in did not finish. Try again.");
      else onToken(token);
    } catch (e) {
      onError(providerMessage(e, "That code did not sign you in. Check it and try again."));
    } finally {
      setBusy(false);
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

  const press = async () => {
    if (modeUp && !agreed) return onError("Accept the Terms and Privacy Policy to create an account");
    onError(null);
    setBusy(true);
    try {
      const flow = await startSSOFlow({ strategy: "oauth_google" });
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
      const token = await getToken();
      if (!token) onError("Sign-in did not finish. Try again.");
      else onToken(token);
    } catch (e) {
      onError(providerMessage(e, "Google sign-in did not work. Try again."));
    } finally {
      setBusy(false);
    }
  };

  return <GoogleButton onPress={() => void press()} busy={busy} disabled={disabled} />;
}

/** Deletion confirmation: mints a fresh provider token for the server to check. */
export function ReauthButton({ expectedProviderId, disabled, onToken, onError }: { expectedProviderId?: string | null; disabled?: boolean; onToken: (token: string) => void; onError: (message: string | null) => void }) {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const [busy, setBusy] = useState(false);
  if (!isLoaded || !isSignedIn || !user) return null;
  if (expectedProviderId && user.id !== expectedProviderId) {
    return <Text className="text-[15px] leading-[20px] text-destructive">The account signed in on this phone is not this account.</Text>;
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
