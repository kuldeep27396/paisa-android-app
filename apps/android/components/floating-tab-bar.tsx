import { router } from "expo-router";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { LinearGradient } from "expo-linear-gradient";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "@/components/paisa/kit";
import { Text } from "@/components/ui/Text";
import type { AppTab } from "@/lib/tabs";
import { glass, useAppColorScheme, useThemeColors } from "@/lib/theme";
import { useToastClearance } from "@/lib/toast-clearance";

const BAR_HEIGHT = 64;
const BAR_GAP = 12;
const MIC = 58;

/** Bottom space a tab screen's scroll content needs to clear the floating dock. */
export function useTabBarClearance(): number {
  return BAR_HEIGHT + BAR_GAP * 2 + useSafeAreaInsets().bottom;
}

/**
 * The dock: a detached smoked-glass pill above the bottom safe area. Outline icons in one color, no badges, and the
 * microphone raised in the middle inside a thin gold ring, because speaking is the fastest way to add an expense.
 */
export function FloatingTabBar({ state, emitter, navigateToTab, tabs }: BottomTabBarProps & { tabs: AppTab[] }) {
  const colors = useThemeColors();
  const smoke = glass[useAppColorScheme()];
  const insets = useSafeAreaInsets();
  useToastClearance(BAR_HEIGHT + BAR_GAP);

  const shown = tabs.flatMap((tab) => {
    const route = state.routes.find((r) => r.name === tab.name);
    return route ? [{ tab, route }] : [];
  });
  const half = Math.ceil(shown.length / 2);

  const item = ({ tab, route }: (typeof shown)[number]) => {
    const focused = state.routes[state.index]?.key === route.key;
    const tint = focused ? colors.foreground : colors.mutedForeground;
    return (
      <Pressable
        key={route.key}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        aria-selected={focused}
        accessibilityLabel={tab.title}
        onPress={() => {
          const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        }}
        className="active:opacity-60"
        style={{ flex: 1, minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center", gap: 3 }}
      >
        <Icon name={tab.sf.default} android={tab.md} size={23} color={tint} />
        <Text className={focused ? "text-[10px] font-semibold leading-[13px]" : "text-[10px] font-medium leading-[13px]"} style={{ color: tint, flexShrink: 0 }}>
          {tab.title}
        </Text>
      </Pressable>
    );
  };

  return (
    <>
      {/* Content fades into the ground under the dock, so a row never reads through the glass. */}
      <LinearGradient
        pointerEvents="none"
        colors={[`${colors.background}00`, colors.background]}
        locations={[0, 0.62]}
        style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: BAR_HEIGHT + BAR_GAP * 2 + insets.bottom + 28 }}
      />
      <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: BAR_GAP + insets.bottom, alignItems: "center", paddingHorizontal: 16 }}>
        <View
          accessibilityRole="tablist"
          style={[
            { flexDirection: "row", alignItems: "center", height: BAR_HEIGHT, width: "100%", maxWidth: 420, paddingHorizontal: 8, borderRadius: BAR_HEIGHT / 2, backgroundColor: smoke.fill, borderWidth: 1, borderColor: smoke.edge },
            Platform.OS === "web" ? ({ backdropFilter: "blur(24px)" } as object) : null,
          ]}
        >
          {shown.slice(0, half).map(item)}
          <View style={{ width: MIC + 12, alignItems: "center" }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Speak an expense"
              onPress={() => router.push("/voice")}
              className="active:opacity-80"
              style={{ width: MIC, height: MIC, borderRadius: MIC / 2, marginTop: -22, padding: 3, borderWidth: 1.5, borderColor: colors.gold, backgroundColor: colors.background }}
            >
              <View style={{ flex: 1, borderRadius: MIC / 2, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}>
                <Icon name="mic" android="mic" size={24} color={colors.primaryForeground} />
              </View>
            </Pressable>
          </View>
          {shown.slice(half).map(item)}
        </View>
      </View>
    </>
  );
}
