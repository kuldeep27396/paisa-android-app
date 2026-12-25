// Gesture handler must load before navigation modules (Expo Router requirement).
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "../global.css";
import Constants from "expo-constants";
import { useFonts } from "expo-font";
import * as Linking from "expo-linking";
import { Stack, ThemeProvider, useGlobalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { colorScheme } from "nativewind";
import { useEffect, useLayoutEffect, useState } from "react";
import { AppState, Platform, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { PreviewErrorReporter } from "../components/preview-error-reporter";
import { isEmbeddedWeb, PreviewSafeArea } from "../components/preview-safe-area";
import { PreviewTextSelection } from "../components/preview-text-selection";
import { SimulatorGuard } from "../components/simulator-guard";
import { platformStackOptions } from "../components/native/stackOptions";
import { OSBridge } from "../components/os/OSBridge";
import { ProviderGate } from "../components/paisa/AuthMethods";
import { LockGate } from "../components/paisa/LockGate";
import { Reminders } from "../components/paisa/Reminders";
import { sweepStatementPdfCache } from "../lib/device/cardBill";
import { dailyDriveBackup, hydrateDrive } from "../lib/device/drive";
import { clearOutbox, exportTextFile } from "../lib/device/files";
import { startModelAutoRetry } from "../lib/device/model";
import { useT } from "../lib/i18n";
import { getSession, hydrateSession, updateSessionUser, useSession } from "../lib/session";
import { refreshFromServer, runSync, startSync } from "../lib/sync";
import { fontFiles } from "../lib/fonts";
import { runRecurring } from "../lib/paisa/extras";
import { todayIso } from "../lib/paisa/utils/date";
import { ExpandHost } from "../components/ui/ExpandCard";
import { ReduceMotionSync, useEntranceReady } from "../lib/motion";
import { act, damagedSaveRaw, getDb, hydrate, isBookReady, isSampleMode, restoreLastGood, retryOpen, retrySave, setSampleMode, startFreshBook, useDb, useHydrated, useSaveStatus } from "../lib/paisa/store";
import { navigationThemes, useAppColorScheme, useThemeColors } from "../lib/theme";
import { Button } from "../components/ui/Button";
import { Text } from "../components/ui/Text";
import { ToastHost } from "../components/ui/Toast";
import { api, messageOf } from "../services/api";

// Only Quick view has a document; the phone's type check has no DOM types.
declare const document: {
  documentElement: { classList: { toggle(token: string, force?: boolean): void } };
};

const userInterfaceStyle = Constants.expoConfig?.userInterfaceStyle ?? "light";

// A screen opened directly by a reload gets the home screen under it, so back works.
// Resolved from existing routes: an anchor naming a missing route throws on launch.
const homeRoutes =
  __DEV__ && isEmbeddedWeb
    ? require.context("./", true, /^\.\/(?:(?:\([^/]+\)\/)?index|\([^/]+\)\/_layout)\.[jt]sx?$/)
    : null;

/** Returns the route name of the app's home screen, or undefined when there is no single one. */
function findHomeRoute(routeFiles: string[]): string | undefined {
  const groups = routeFiles
    .filter((file) => /\/index\.[jt]sx?$/.test(file))
    .map((file) => /^\.\/(\([^/]+\))\//.exec(file)?.[1]);
  if (groups.includes(undefined)) return "index";
  if (groups.length !== 1) return undefined;
  // A group without its own _layout names its home route "(group)/index".
  const group = groups[0];
  // Expo Router splits an array group such as "(home,search)" into routes named per member.
  if (group?.includes(",")) return undefined;
  return routeFiles.some((file) => file.startsWith(`./${group}/_layout.`)) ? group : `${group}/index`;
}

export const unstable_settings = {
  get anchor() {
    return homeRoutes ? findHomeRoute(homeRoutes.keys()) : undefined;
  },
};

export default function RootLayout() {
  const scheme = useAppColorScheme();
  const entranceReady = useEntranceReady();
  const hydrated = useHydrated();
  const save = useSaveStatus();
  const theme = useDb().settings.theme;
  const c = useThemeColors();
  // A typeface that fails to load must not keep the app closed: the screens then fall back to the phone's own.
  const [fontsLoaded, fontsFailed] = useFonts(fontFiles);

  const sampleParam = useGlobalSearchParams<{ "sample-data"?: string }>()["sample-data"];

  useEffect(() => {
    // A link carrying sample-data=1 opens the app on a made-up book, for store screenshots.
    Linking.getInitialURL()
      .then((url) => {
        if (url?.includes("sample-data=1")) setSampleMode(true);
      })
      .catch(() => {})
      // The sign-in decides whose book opens; the session is read first so the right book is loaded.
      .finally(() => void hydrateSession().then(() => hydrate(getSession()?.user.id)).catch(() => void hydrate()));
  }, []);

  useEffect(() => {
    if (sampleParam === "1") setSampleMode(true);
    if (sampleParam === "0") setSampleMode(false);
  }, [sampleParam]);

  // The appearance chosen in Settings; "system" follows the phone.
  useEffect(() => {
    if (!hydrated) return;
    if (Platform.OS === "web" && theme === "system" && userInterfaceStyle !== "automatic") return;
    colorScheme.set(theme);
    // In Quick view, set() can clear <html>'s `dark` class without the resolved scheme changing, which leaves the
    // class-based colors light while everything read from the hook is dark. Put the class back to match.
    if (Platform.OS === "web") document.documentElement.classList.toggle("dark", colorScheme.get() === "dark");
  }, [hydrated, theme]);

  // Repeating expenses that came due while the app was closed are written when it opens or comes back.
  // Never run saves, sync, recurring entries or backup while the open book failed to open or is unreadable.
  useEffect(() => {
    if (!hydrated || save.readFailed || save.unreadable) return;
    const run = () => {
      if (!isBookReady()) return;
      act((current) => runRecurring(current, todayIso()));
      // The Drive backup, when it is on, is refreshed at most once a day and only if something changed.
      void dailyDriveBackup();
      void runSync();
      void refreshFromServer();
    };
    act((current) => runRecurring(current, todayIso()));
    void hydrateDrive().then(() => {
      if (isBookReady()) return dailyDriveBackup();
    });
    startSync();
    void refreshFromServer();
    clearOutbox();
    void sweepStatementPdfCache();
    const sub = AppState.addEventListener("change", (state) => state === "active" && run());
    return () => sub.remove();
  }, [hydrated, save.readFailed, save.unreadable]);

  // Download the on-device model in the background using device-wide preferences (Wi-Fi only by default).
  // Gate on hydrated, readable, non-sample book so a failed first open never persists default preferences.
  useEffect(() => {
    if (!hydrated || save.readFailed || save.unreadable || isSampleMode()) return;
    const settings = getDb().settings;
    return startModelAutoRetry({
      wifiOnly: settings.wifiOnly,
      aiModelDisabled: settings.aiModelDisabled,
    });
  }, [hydrated, save.readFailed, save.unreadable]);

  const t = useT();
  const pushed = (title: string) => ({
    headerShown: true,
    title: t(title),
    headerShadowVisible: false,
    headerBackButtonDisplayMode: "minimal" as const,
    headerTintColor: c.primary,
    headerTitleStyle: { color: c.foreground, fontFamily: "PlusJakartaSans_700Bold" },
    headerStyle: Platform.OS === "web" ? { backgroundColor: c.background } : undefined,
  });

  useLayoutEffect(() => {
    // Native applies app.json's userInterfaceStyle itself; on web nothing reads it, so seed NativeWind's store.
    if (Platform.OS !== "web") return;
    colorScheme.set(userInterfaceStyle === "automatic" ? "system" : userInterfaceStyle);
  }, []);

  useLayoutEffect(() => {
    // NativeWind's web store follows the OS while unpinned but only toggles <html>'s `dark` class from set().
    if (Platform.OS !== "web") return;
    document.documentElement.classList.toggle("dark", scheme === "dark");
  }, [scheme]);

  // A few milliseconds on Android and web, while storage answers which screens have had their entrance.
  if (!entranceReady || !hydrated || (!fontsLoaded && !fontsFailed)) return null;

  // Native gesture components need this root, and Expo Router does not provide it.
  return (
    <ProviderGate>
      <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <PreviewErrorReporter>
          <PreviewSafeArea>
            <SimulatorGuard>
              <ThemeProvider value={navigationThemes[scheme]}>
                <PreviewTextSelection />
                <ReduceMotionSync />
                <OSBridge />
                <StatusBar style="auto" />
                <ExpandHost>
                  <Stack
                    screenOptions={{
                      headerShown: false,
                      ...platformStackOptions,
                      contentStyle: { backgroundColor: c.background },
                    }}
                  >
                    <Stack.Screen name="(tabs)" />
                    <Stack.Screen name="onboarding" />
                    <Stack.Screen name="add" options={pushed("Add expense")} />
                    <Stack.Screen name="voice" options={pushed("Speak an expense")} />
                    <Stack.Screen name="receipt" options={pushed("Photo of a bill")} />
                    <Stack.Screen name="sign-in" options={pushed("Account")} />
                    <Stack.Screen name="profile" options={pushed("Profile")} />
                    <Stack.Screen name="delete-account" options={pushed("Delete account")} />
                    <Stack.Screen name="friends/add" options={pushed("Add friend")} />
                    <Stack.Screen name="invite/[token]" options={pushed("Invite")} />
                    <Stack.Screen name="insights" options={pushed("Insights")} />
                    <Stack.Screen name="quick" options={pushed("Type an expense")} />
                    <Stack.Screen name="expense/edit" options={pushed("Expense")} />
                    <Stack.Screen name="group/[id]" options={pushed("Group")} />
                    <Stack.Screen name="group/edit" options={pushed("Group")} />
                    <Stack.Screen name="settlement/new" options={pushed("Record a payment")} />
                    <Stack.Screen name="people" options={pushed("People")} />
                    <Stack.Screen name="accounts" options={pushed("Ways to pay")} />
                    <Stack.Screen name="categories" options={pushed("Categories")} />
                    <Stack.Screen name="budgets" options={pushed("Budgets")} />
                    <Stack.Screen name="search" options={pushed("Search")} />
                    <Stack.Screen name="ask" options={pushed("Ask your money")} />
                    <Stack.Screen name="model" options={pushed("On-device AI")} />
                    <Stack.Screen name="backup" options={pushed("Backup and export")} />
                    <Stack.Screen name="privacy" options={pushed("Privacy policy")} />
                    <Stack.Screen name="terms" options={pushed("Terms")} />
                    <Stack.Screen name="friend/[id]" options={pushed("Friend")} />
                    <Stack.Screen name="recurring" options={pushed("Repeating expenses")} />
                    <Stack.Screen name="income" options={pushed("Income")} />
                    <Stack.Screen name="cards" options={pushed("Credit cards")} />
                    <Stack.Screen name="card-bill" options={pushed("Statement review")} />
                  </Stack>
                </ExpandHost>
                {save.readFailed ? <SaveReadFailure /> : save.unreadable ? <SaveRecovery /> : null}
                {!save.readFailed && !save.unreadable ? <TermsGate /> : null}
                {save.failed && !save.readFailed && !save.unreadable ? <SaveBanner /> : null}
                <ToastHost />
                <Reminders />
                <LockGate />
              </ThemeProvider>
            </SimulatorGuard>
          </PreviewSafeArea>
        </PreviewErrorReporter>
      </SafeAreaProvider>
    </GestureHandlerRootView>
    </ProviderGate>
  );
}

/** Reading the saved book threw an error. Never overwrite it with a blank snapshot; retry the read instead. */
function SaveReadFailure() {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const retry = async () => {
    setBusy(true);
    setNote(null);
    const ok = await retryOpen();
    if (!ok) setNote("Could not open your saved records yet. Nothing was overwritten. Try again.");
    setBusy(false);
  };
  return (
    <View className="absolute inset-0 justify-center bg-background px-margin" style={{ zIndex: 40, paddingBottom: insets.bottom + 24 }}>
      <View className="gap-stack">
        <Text accessibilityRole="header" className="text-[24px] font-bold leading-[30px] text-foreground">
          Could not open your saved records
        </Text>
        <Text className="text-[17px] leading-[22px] text-foreground">
          Paisa has not changed or overwritten anything. Try opening them again.
        </Text>
        <Button className="min-h-[52px]" disabled={busy} onPress={() => void retry()}>
          {busy ? "Opening…" : "Retry opening"}
        </Button>
        {note ? <Text className="text-[15px] leading-[20px] text-destructive">{note}</Text> : null}
      </View>
    </View>
  );
}

/** The saved book could not be read. It is left untouched until the person restores, exports or starts again. */
function SaveRecovery() {
  const insets = useSafeAreaInsets();
  const save = useSaveStatus();
  const [confirmFresh, setConfirmFresh] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const restore = async () => {
    setNote(null);
    if (!(await restoreLastGood())) setNote("No readable last-good copy was found. Export the damaged save, or start fresh and restore a backup file.");
  };
  const exportDamaged = async () => {
    const raw = damagedSaveRaw();
    if (!raw) return;
    try {
      await exportTextFile(`paisa-damaged-save-${todayIso()}.txt`, raw, "text/plain");
    } catch {
      setNote("The damaged save could not be exported. It is still here; try again.");
    }
  };
  return (
    <View className="absolute inset-0 justify-center bg-background px-margin" style={{ zIndex: 40, paddingBottom: insets.bottom + 24 }}>
      <View className="gap-stack">
        <Text accessibilityRole="header" className="text-[24px] font-bold leading-[30px] text-foreground">
          Your saved records could not be read
        </Text>
        <Text className="text-[17px] leading-[22px] text-foreground">
          Paisa has not overwritten them. Restore the last good copy, export the damaged save for safekeeping, or start again and restore a backup file afterwards.
        </Text>
        <Button className="min-h-[52px]" disabled={!save.hasGood} onPress={() => void restore()}>
          Restore last good copy
        </Button>
        <Button variant="tinted" className="min-h-[52px]" onPress={() => void exportDamaged()}>
          Export damaged save
        </Button>
        <Button
          variant="ghost"
          className="min-h-[52px]"
          onPress={() => {
            if (confirmFresh) startFreshBook();
            else setConfirmFresh(true);
          }}
        >
          {confirmFresh ? "Tap again to start fresh" : "Start fresh"}
        </Button>
        {note ? <Text className="text-[15px] leading-[20px] text-destructive">{note}</Text> : null}
      </View>
    </View>
  );
}

/** A save failed: the change is on screen but not yet on the phone's storage, and retrying is one tap away. */
function SaveBanner() {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="absolute flex-row items-center gap-stack rounded-card border border-border bg-card px-inset py-stack"
      style={{ zIndex: 30, left: 16, right: 16, bottom: insets.bottom + 84 }}
    >
      <Text className="flex-1 text-[15px] leading-[20px] text-foreground">Some changes are not saved on this phone yet.</Text>
      <Button variant="tinted" className="min-h-[44px]" onPress={retrySave}>
        Retry
      </Button>
    </View>
  );
}

/** A signed-in account that has not accepted the terms yet: records stay on the phone until it does. */
function TermsGate() {
  const session = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!session || session.user.termsAcceptedAt) return null;
  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await updateSessionUser(await api.acceptTerms());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="absolute inset-0 justify-center bg-background px-margin" style={{ zIndex: 40, paddingBottom: insets.bottom + 24 }}>
      <View className="gap-stack">
        <Text accessibilityRole="header" className="text-[24px] font-bold leading-[30px] text-foreground">
          Before anything syncs
        </Text>
        <Text className="text-[17px] leading-[22px] text-foreground">
          Your records stay on this phone until you accept the Terms. Please read them first; accepting takes one tap.
        </Text>
        <Button className="min-h-[52px]" disabled={busy} onPress={() => void accept()}>
          {busy ? "One moment…" : "I agree to the Terms"}
        </Button>
        <Button variant="tinted" className="min-h-[52px]" onPress={() => router.push("/terms")}>
          Read the Terms
        </Button>
        <Button variant="ghost" className="min-h-[52px]" onPress={() => router.push("/privacy")}>
          Read the Privacy Policy
        </Button>
        {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
      </View>
    </View>
  );
}
