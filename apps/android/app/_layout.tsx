// Gesture handler must load before navigation modules (Expo Router requirement).
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "../global.css";
import Constants from "expo-constants";
import { useFonts } from "expo-font";
import * as Linking from "expo-linking";
import { Stack, ThemeProvider, useGlobalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { colorScheme } from "nativewind";
import { useEffect, useLayoutEffect } from "react";
import { AppState, Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { LovablePreviewErrorReporter } from "../components/lovable-preview-error-reporter";
import { isEmbeddedWeb, LovablePreviewSafeArea } from "../components/lovable-preview-safe-area";
import { LovablePreviewTextSelection } from "../components/lovable-preview-text-selection";
import { LovableSimulatorGuard } from "../components/lovable-simulator-guard";
import { platformStackOptions } from "../components/native/stackOptions";
import { OSBridge } from "../components/os/OSBridge";
import { LockGate } from "../components/paisa/LockGate";
import { Reminders } from "../components/paisa/Reminders";
import { dailyDriveBackup, hydrateDrive } from "../lib/device/drive";
import { clearOutbox } from "../lib/device/files";
import { cleanReceipts } from "../lib/device/receipts";
import { useT } from "../lib/i18n";
import { hydrateSession } from "../lib/session";
import { refreshFromServer, runSync, startSync } from "../lib/sync";
import { fontFiles } from "../lib/fonts";
import { runRecurring } from "../lib/paisa/extras";
import { todayIso } from "../lib/paisa/utils/date";
import { ExpandHost } from "../components/ui/ExpandCard";
import { ReduceMotionSync, useEntranceReady } from "../lib/motion";
import { act, getDb, hydrate, isSampleMode, setSampleMode, useDb, useHydrated } from "../lib/paisa/store";
import { navigationThemes, useAppColorScheme, useThemeColors } from "../lib/theme";
import { ToastHost } from "../components/ui/Toast";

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
  const theme = useDb().settings.theme;
  const c = useThemeColors();
  // A typeface that fails to load must not keep the app closed: the screens then fall back to the phone's own.
  const [fontsLoaded, fontsFailed] = useFonts(fontFiles);

  const sampleParam = useGlobalSearchParams<{ "lovable-sample-data"?: string }>()["lovable-sample-data"];

  useEffect(() => {
    // A link carrying lovable-sample-data=1 opens the app on a made-up book, for store screenshots.
    Linking.getInitialURL()
      .then((url) => {
        if (url?.includes("lovable-sample-data=1")) setSampleMode(true);
      })
      .catch(() => {})
      .finally(() => void hydrateSession().finally(hydrate));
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
  useEffect(() => {
    if (!hydrated) return;
    const run = () => {
      act((current) => runRecurring(current, todayIso()));
      // The Drive backup, when it is on, is refreshed at most once a day and only if something changed.
      void dailyDriveBackup();
      void runSync();
      void refreshFromServer();
    };
    act((current) => runRecurring(current, todayIso()));
    void hydrateDrive().then(dailyDriveBackup);
    startSync();
    void refreshFromServer();
    clearOutbox();
    if (!isSampleMode()) cleanReceipts(new Set(getDb().expenses.flatMap((expense) => expense.receipt ?? [])));
    const sub = AppState.addEventListener("change", (state) => state === "active" && run());
    return () => sub.remove();
  }, [hydrated]);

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

  return (
    // Native gesture components need this root, and Expo Router does not provide it.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <LovablePreviewErrorReporter>
          <LovablePreviewSafeArea>
            <LovableSimulatorGuard>
              <ThemeProvider value={navigationThemes[scheme]}>
                <LovablePreviewTextSelection />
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
                    <Stack.Screen name="friend/[id]" options={pushed("Friend")} />
                    <Stack.Screen name="recurring" options={pushed("Repeating expenses")} />
                    <Stack.Screen name="income" options={pushed("Income")} />
                    <Stack.Screen name="cards" options={pushed("Credit cards")} />
                  </Stack>
                </ExpandHost>
                <ToastHost />
                <Reminders />
                <LockGate />
              </ThemeProvider>
            </LovableSimulatorGuard>
          </LovablePreviewSafeArea>
        </LovablePreviewErrorReporter>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
