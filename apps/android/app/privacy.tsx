import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "@/components/ui/Text";
import { readable } from "@/lib/layout";
import { PRIVACY_POLICY, PRIVACY_UPDATED } from "@/lib/paisa/privacyPolicy";

export default function Privacy() {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView className="bg-background" contentContainerStyle={{ ...readable, paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 32 }}>
      {PRIVACY_POLICY.map((section) => (
        <View key={section.title} className="gap-stack">
          <Text accessibilityRole="header" className="text-[22px] font-bold leading-[28px] text-foreground">
            {section.title}
          </Text>
          {section.body.map((paragraph) => (
            <Text key={paragraph} className="text-[17px] leading-[24px] text-foreground">
              {paragraph}
            </Text>
          ))}
        </View>
      ))}
      <Text className="text-[13px] leading-[18px] text-muted-foreground">Last updated {PRIVACY_UPDATED}</Text>
    </ScrollView>
  );
}
