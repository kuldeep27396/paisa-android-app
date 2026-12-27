import Constants from "expo-constants";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AppState, Linking, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTabBarClearance } from "@/components/floating-tab-bar";
import { SegmentedControl, Toggle } from "@/components/native";
import { ConfirmSheet, Field, Icon, ListRow, SectionTitle, Sheet, StatusScrim } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { canExport, exportTextFile } from "@/lib/device/files";
import { askToUnlock, lockSupported, phoneHasLock } from "@/lib/device/lock";
import { askForReminders, remindersSupported } from "@/lib/device/notify";
import { recurringList } from "@/lib/paisa/extras";
import { engineAvailable, useModelStatus } from "@/lib/device/model";
import { useT } from "@/lib/i18n";
import { readable } from "@/lib/layout";
import { monthStartDayOf } from "@/lib/paisa/analytics/ranges";
import { canChangeCurrency } from "@/lib/paisa/books";
import type { ThemeChoice } from "@/lib/paisa/db";
import { CURRENCIES } from "@/lib/paisa/domain/money";
import * as svc from "@/lib/paisa/services";
import { expensesCsv } from "@/lib/paisa/backup/csv";
import { act, useDb } from "@/lib/paisa/store";
import { todayIso } from "@/lib/paisa/utils/date";
import { PRIVACY_CONTACT } from "@/lib/paisa/privacyPolicy";
import { getSession, updateSessionUser, useSession } from "@/lib/session";
import { api, messageOf } from "@/services/api";
import { useThemeColors } from "@/lib/theme";

const THEMES: { label: string; value: ThemeChoice }[] = [
  { label: "Phone setting", value: "system" },
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];

export default function Settings() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const c = useThemeColors();
  const [sheet, setSheet] = useState<"name" | "upi" | "currency" | "group" | "language" | "monthStart" | null>(null);
  const [remindNote, setRemindNote] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [upi, setUpi] = useState("");
  const [upiError, setUpiError] = useState<string | null>(null);
  const me = svc.me(db);
  const groups = svc.activeGroups(db);
  const defaultGroup = groups.find((g) => g.id === db.settings.defaultGroupId);
  const defaultAccount = svc.accounts(db).find((a) => a.isDefault);
  const currency = svc.currencyOf(db);
  const tr = useT();
  const monthStartDay = monthStartDayOf(db.settings.monthStartDay);
  const model = useModelStatus();
  const [lockNote, setLockNote] = useState<string | null>(null);
  const session = useSession();
  const toast = useToast();
  const [clearing, setClearing] = useState(false);
  const [working, setWorking] = useState<"export" | "clear" | null>(null);

  // The website confirms the address; pick that up when this screen is shown or the app comes back.
  const refreshSessionUser = useCallback(() => {
    if (!getSession()) return;
    api.getMe().then(updateSessionUser).catch(() => {});
  }, []);
  useFocusEffect(refreshSessionUser);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => state === "active" && refreshSessionUser());
    return () => sub.remove();
  }, [refreshSessionUser]);

  // With an account the file comes from the server, which also holds what friends shared; without one it is made here.
  const exportData = async () => {
    setWorking("export");
    try {
      const csv = session ? await api.exportMyData() : expensesCsv(db);
      await exportTextFile(`paisa-export-${todayIso()}.csv`, csv, "text/csv");
    } catch (e) {
      toast.show({ message: session ? messageOf(e) : "The file could not be made. Try again.", symbol: "exclamationmark.triangle" });
    } finally {
      setWorking(null);
    }
  };
  const clearAiHistory = async () => {
    setWorking("clear");
    try {
      await api.clearAiHistory();
      toast.show({ message: "Photo reading history cleared" });
    } catch (e) {
      toast.show({ message: messageOf(e), symbol: "exclamationmark.triangle" });
    } finally {
      setWorking(null);
    }
  };
  // Beta feedback goes through the person's own email app, with the build prefilled and nothing attached.
  const sendFeedback = () => {
    const version = Constants.expoConfig?.version ?? "1.0.0";
    const build = Constants.nativeBuildVersion ?? "";
    const subject = encodeURIComponent(`Paisa beta feedback (${version}${build ? ` build ${build}` : ""})`);
    const body = encodeURIComponent(
      `App version: ${version}${build ? ` (${build})` : ""}\nPhone model and Android version: \n\nWhat happened:\n\nSteps to reproduce:\n`,
    );
    void Linking.openURL(`mailto:${PRIVACY_CONTACT}?subject=${subject}&body=${body}`).catch(() =>
      toast.show({ message: `No email app was found. Write to ${PRIVACY_CONTACT} instead.` }),
    );
  };
  const confirmEmail = async () => {
    try {
      await api.requestEmailVerification();
      toast.show({ message: "Link sent. Open your email to confirm.", symbol: "checkmark" });
    } catch (e) {
      toast.show({ message: messageOf(e), symbol: "exclamationmark.triangle" });
    }
  };
  const modelLabel = !engineAvailable ? "Not available" : model.state === "ready" ? "On this phone" : model.state === "downloading" ? "Downloading" : "Not downloaded";

  // Turning the lock on or off both need the phone's own unlock to succeed first.
  const setLock = async (next: boolean) => {
    setLockNote(null);
    if (next && !(await phoneHasLock())) {
      setLockNote("Set up a fingerprint or screen lock in the phone's settings first.");
      return;
    }
    if (await askToUnlock(next ? "Confirm to turn on app lock" : "Confirm to turn off app lock")) {
      act((d) => svc.updateSettings(d, { appLock: next }));
    }
  };

  // Reminders are off until asked for; Android shows its own prompt the first time.
  const setReminder = async (key: "remindOwed" | "monthSummary", next: boolean) => {
    setRemindNote(null);
    if (next && !(await askForReminders())) {
      setRemindNote("Notifications are turned off for Paisa. Allow them in the phone's settings first.");
      return;
    }
    act((d) => svc.updateSettings(d, { [key]: next }));
  };
  const repeating = recurringList(db).length;

  const choice = (label: string, selected: boolean, onPress: () => void) => (
    <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} className="min-h-[52px] flex-row items-center gap-item active:opacity-60">
      <Text raw className="flex-1 text-[17px] leading-[22px] text-foreground">{label}</Text>
      {selected ? <Icon name="checkmark" size={20} color={c.primary} /> : null}
    </Pressable>
  );

  return (
    <View className="flex-1 bg-background">
    <ScrollView className="bg-background" contentContainerStyle={{ ...readable, paddingTop: insets.top + 12, paddingBottom: clearance + 48 }}>
      <Text accessibilityRole="header" className="px-margin text-[34px] font-bold leading-[41px] tracking-tight text-foreground">
        Settings
      </Text>

      <SectionTitle>You</SectionTitle>
      {session ? (
        <ListRow
          leading={<Icon name="person.circle" size={22} color={c.primary} />}
          title="Profile"
          detail={session.user.username ? `@${session.user.username}` : session.user.email ?? "Name, @username and UPI ID"}
          chevron
          onPress={() => router.push("/profile")}
        />
      ) : (
        <ListRow
          leading={<Icon name="person.circle" size={22} color={c.primary} />}
          title="Sign in or create account"
          detail="To add friends and sync"
          chevron
          onPress={() => router.push("/sign-in")}
        />
      )}
      {session && session.user.provider === "email" && session.user.emailVerified === false ? (
        <ListRow title="Confirm your email" detail="Get a link by email" chevron onPress={confirmEmail} />
      ) : null}
      <ListRow
        title="Your name"
        trailing={<Text raw className="text-[17px] text-muted-foreground">{me?.name ?? ""}</Text>}
        chevron
        onPress={() => {
          if (session) return router.push("/profile");
          setName(me?.name ?? "");
          setSheet("name");
        }}
      />
      <ListRow
        title="Your UPI ID"
        detail="So friends can pay you"
        trailing={<Text className="text-[17px] text-muted-foreground">{me?.upiId ?? "Not set"}</Text>}
        chevron
        last
        onPress={() => {
          if (session) return router.push("/profile");
          setUpi(me?.upiId ?? "");
          setUpiError(null);
          setSheet("upi");
        }}
      />

      <SectionTitle>Preferences</SectionTitle>
      <ListRow title="Language" trailing={<Text raw className="text-[17px] text-muted-foreground">{db.settings.language === "hi" ? "हिन्दी" : "English"}</Text>} chevron onPress={() => setSheet("language")} />
      <ListRow title="Currency" trailing={<Text className="text-[17px] text-muted-foreground">{currency.code}</Text>} chevron onPress={() => setSheet("currency")} />
      <ListRow title="Month starts on" detail="Choose your payday or any other date" trailing={<Text className="text-[17px] text-muted-foreground">{`Day ${monthStartDay}`}</Text>} chevron onPress={() => setSheet("monthStart")} />
      <ListRow title="Default group" detail="Where quick entries go" trailing={<Text className="text-[17px] text-muted-foreground">{defaultGroup?.name ?? "None"}</Text>} chevron onPress={() => setSheet("group")} />
      <ListRow title="Default way to pay" trailing={<Text className="text-[17px] text-muted-foreground">{defaultAccount?.name ?? "None"}</Text>} chevron last onPress={() => router.push("/accounts")} />
      <View className="gap-stack px-margin pt-item">
        <Text className="text-[13px] font-semibold text-muted-foreground">Appearance</Text>
        <SegmentedControl options={THEMES} value={db.settings.theme} onChange={(theme) => act((d) => svc.updateSettings(d, { theme }))} />
      </View>

      <SectionTitle>Your lists</SectionTitle>
      <ListRow leading={<Icon name="chart.bar" size={22} color={c.primary} />} title="Insights" chevron onPress={() => router.push("/insights")} />
      <ListRow leading={<Icon name="person.2" size={22} color={c.primary} />} title="People" chevron onPress={() => router.push("/people")} />
      <ListRow leading={<Icon name="creditcard" size={22} color={c.primary} />} title="Ways to pay" chevron onPress={() => router.push("/accounts")} />
      <ListRow leading={<Icon name="tag" size={22} color={c.primary} />} title="Categories" chevron onPress={() => router.push("/categories")} />
      <ListRow leading={<Icon name="chart.pie" size={22} color={c.primary} />} title="Budgets" chevron onPress={() => router.push("/budgets")} />
      <ListRow leading={<Icon name="repeat" size={22} color={c.primary} />} title="Repeating expenses" trailing={repeating ? <Text className="text-[17px] text-muted-foreground">{String(repeating)}</Text> : undefined} chevron onPress={() => router.push("/recurring")} />
      <ListRow leading={<Icon name="banknote" android="payments" size={22} color={c.primary} />} title="Income" chevron onPress={() => router.push("/income")} />
      <ListRow
        leading={<Icon name="creditcard" android="credit_card" size={22} color={c.primary} />}
        title="Credit cards"
        detail="Which ones you have. No card numbers"
        trailing={db.settings.cardIds?.length ? <Text className="text-[17px] text-muted-foreground">{String(db.settings.cardIds.length)}</Text> : undefined}
        chevron
        last
        onPress={() => router.push("/cards")}
      />

      <SectionTitle>Reminders</SectionTitle>
      <View className="gap-stack px-margin">
        <Toggle
          label="Money owed to you"
          detail={remindersSupported ? "A reminder two weeks after a friend last paid or added anything, then weekly" : "Available in the installed app"}
          value={db.settings.remindOwed && remindersSupported}
          onChange={(next) => setReminder("remindOwed", next)}
          disabled={!remindersSupported}
        />
        <Toggle
          label="Month summary"
          detail={remindersSupported ? "Last month’s spending at 9 am on the day your month starts" : "Available in the installed app"}
          value={db.settings.monthSummary && remindersSupported}
          onChange={(next) => setReminder("monthSummary", next)}
          disabled={!remindersSupported}
        />
        {remindNote ? <Text className="text-[13px] leading-[18px] text-destructive">{remindNote}</Text> : null}
        {remindersSupported ? <Text className="text-[13px] leading-[18px] text-muted-foreground">Reminders are planned on this phone. Nothing is sent to a server.</Text> : null}
      </View>

      <SectionTitle>Safety and backup</SectionTitle>
      <View className="px-margin">
        <Toggle
          label="App lock"
          detail={lockSupported ? lockNote ?? "Ask for your fingerprint or screen lock when Paisa opens" : "Available in the installed app"}
          value={db.settings.appLock && lockSupported}
          onChange={setLock}
          disabled={!lockSupported}
        />
      </View>
      <ListRow leading={<Icon name="square.and.arrow.up" android="ios_share" size={22} color={c.primary} />} title="Backup and export" chevron onPress={() => router.push("/backup")} />
      <ListRow
        leading={<Icon name="sparkles" android="auto_awesome" size={22} color={c.primary} />}
        title="On-device AI"
        trailing={<Text className="text-[17px] text-muted-foreground">{modelLabel}</Text>}
        chevron
        last
        onPress={() => router.push("/model")}
      />

      <SectionTitle>Privacy</SectionTitle>
      <View className="flex-row items-start gap-item px-margin">
        <Icon name="lock" size={20} color={c.mutedForeground} />
        <Text className="flex-1 text-[15px] leading-[20px] text-muted-foreground">
          {session
            ? "Your records are kept on this phone and on Paisa's server, so friends can share groups with you. There are no ads and no tracking."
            : "Your records are kept on this phone. Signing in also keeps them on Paisa's server, so friends can share groups with you. There are no ads and no tracking."}
        </Text>
      </View>
      <ListRow
        title="Export my data (CSV)"
        detail={canExport ? undefined : "Available in the installed app"}
        chevron
        onPress={canExport && working === null ? exportData : undefined}
      />
      <ListRow
        title="Clear photo reading history"
        detail={session ? "Removes anything the server kept from reading bill photos. Voice is read on this phone and never sent." : "Sign in first. Without an account nothing is sent to a server."}
        chevron={!!session}
        onPress={session && working === null ? () => setClearing(true) : undefined}
      />
      <ListRow
        title="Send beta feedback"
        detail="Opens your email app with the app version filled in. No records are attached."
        chevron
        onPress={sendFeedback}
      />
      <ListRow title="Privacy policy" chevron onPress={() => router.push("/privacy")} />
      <ListRow title="Terms" chevron onPress={() => router.push("/terms")} />
      <ListRow title={session ? "Delete account and all data" : "Erase everything on this phone"} chevron last onPress={() => router.push("/delete-account")} />

      <Text className="mt-group px-margin text-[13px] leading-[18px] text-muted-foreground">Paisa {Constants.expoConfig?.version ?? "1.0.0"}</Text>

      <Sheet open={sheet === "name"} onClose={() => setSheet(null)} title="Your name">
        <Field label="Name">
          <Input value={name} onChangeText={setName} autoCapitalize="words" autoFocus className="min-h-[52px] text-[17px]" />
        </Field>
        <Button
          disabled={!name.trim() || !me}
          className={name.trim() ? "min-h-[52px]" : "min-h-[52px] opacity-40"}
          onPress={() => {
            if (me) act((d) => svc.updatePerson(d, me.id, { name }));
            setSheet(null);
          }}
        >
          Save
        </Button>
      </Sheet>

      <Sheet open={sheet === "upi"} onClose={() => setSheet(null)} title="Your UPI ID">
        <Field label="UPI ID" error={upiError}>
          <Input value={upi} onChangeText={setUpi} placeholder="name@bank" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoFocus accessibilityLabel="Your UPI ID" className="min-h-[52px] text-[17px]" />
        </Field>
        <Text className="text-[13px] leading-[18px] text-muted-foreground">Optional. Friends and people in your groups can see it, so they can pay you.</Text>
        <Button
          className="min-h-[52px]"
          onPress={() => {
            try {
              if (me) act((d) => svc.updatePerson(d, me.id, { upiId: upi }));
              setSheet(null);
            } catch (e) {
              setUpiError(e instanceof Error ? e.message : "That could not be saved");
            }
          }}
        >
          Save
        </Button>
      </Sheet>

      <ConfirmSheet
        open={clearing}
        title="Clear photo reading history?"
        message="Anything the server kept from reading bill photos is removed. Your voice is turned into text on this phone and is never sent or kept. Your saved expenses stay."
        confirmLabel="Clear history"
        onClose={() => setClearing(false)}
        onConfirm={() => void clearAiHistory()}
      />

      <Sheet open={sheet === "language"} onClose={() => setSheet(null)} title="Language">
        <View>
          {choice("English", db.settings.language !== "hi", () => {
            act((d) => svc.updateSettings(d, { language: "en" }));
            setSheet(null);
          })}
          {choice("हिन्दी", db.settings.language === "hi", () => {
            act((d) => svc.updateSettings(d, { language: "hi" }));
            setSheet(null);
          })}
        </View>
        <Text className="text-[13px] leading-[18px] text-muted-foreground">Names, descriptions and anything you typed stay as you wrote them.</Text>
      </Sheet>

      <Sheet open={sheet === "currency"} onClose={() => setSheet(null)} title="Currency">
        {canChangeCurrency(db) ? (
          <View>
            {CURRENCIES.map((option) =>
              choice(`${option.code}  ${option.symbol.trim()}`, option.code === currency.code, () => {
                act((d) => svc.updateSettings(d, { currencyCode: option.code }));
                setSheet(null);
              }),
            )}
          </View>
        ) : (
          <Text className="text-[15px] leading-[22px] text-muted-foreground">
            Currency cannot be changed after adding expenses, payments, income, or budgets. Existing amounts stay in {currency.code}.
          </Text>
        )}
      </Sheet>

      <Sheet open={sheet === "monthStart"} onClose={() => setSheet(null)} title="Month starts on">
        <View className="flex-row flex-wrap gap-stack">
          {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => {
            const selected = day === monthStartDay;
            return (
              <Pressable
                key={day}
                accessibilityRole="button"
                accessibilityLabel={tr(`Day ${day}`)}
                accessibilityState={{ selected }}
                onPress={() => {
                  act((d) => svc.updateSettings(d, { monthStartDay: day }));
                  setSheet(null);
                }}
                className={selected ? "min-h-[44px] min-w-[44px] items-center justify-center rounded-control bg-primary px-stack" : "min-h-[44px] min-w-[44px] items-center justify-center rounded-control border border-border bg-secondary px-stack"}
              >
                <Text raw mono className={selected ? "text-[15px] font-semibold text-primary-foreground" : "text-[15px] font-medium text-foreground"}>
                  {day}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text className="text-[13px] leading-[18px] text-muted-foreground">Budgets, reports and reminders start on this day. Short months use their last day. Choose 1 for calendar months.</Text>
      </Sheet>

      <Sheet open={sheet === "group"} onClose={() => setSheet(null)} title="Default group">
        <View>
          {groups.map((group) =>
            choice(`${group.emoji ?? ""} ${group.name}`.trim(), group.id === db.settings.defaultGroupId, () => {
              act((d) => svc.updateSettings(d, { defaultGroupId: group.id }));
              setSheet(null);
            }),
          )}
        </View>
      </Sheet>
    </ScrollView>
    <StatusScrim />
    </View>
  );
}
