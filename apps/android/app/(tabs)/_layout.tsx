import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";

import { FloatingTabBar } from "@/components/floating-tab-bar";
import { TAB_ACTION_ROUTE } from "@/components/tab-action-shared";
import { useT } from "@/lib/i18n";
import { useDb } from "@/lib/paisa/store";
import { tabs } from "@/lib/tabs";

// One layout for the phone and Quick view: the dock is drawn by the app, so it looks the same everywhere.
export default function TabsLayout() {
  const t = useT();
  const onboarded = useDb().settings.onboardingDone;
  if (!onboarded) return <Redirect href="/onboarding" />;
  const named = tabs.map((tab) => ({ ...tab, title: t(tab.title) }));
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <FloatingTabBar {...props} tabs={named} />}>
      {tabs.map((tab) => (
        <Tabs.Screen key={tab.name} name={tab.name} options={{ title: t(tab.title) }} />
      ))}
      <Tabs.Screen name={TAB_ACTION_ROUTE} options={{ href: null }} />
    </Tabs>
  );
}
