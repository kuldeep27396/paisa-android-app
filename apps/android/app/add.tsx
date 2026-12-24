import { router, useLocalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, ListRow } from "@/components/paisa/kit";
import { OfflineBanner } from "@/components/paisa/remote";
import { Text } from "@/components/ui/Text";
import { readable } from "@/lib/layout";
import { useThemeColors } from "@/lib/theme";

/** The three ways to add an expense. Speaking and a bill photo both end on a draft to check; nothing is saved from here. */
export default function AddExpense() {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const insets = useSafeAreaInsets();
  const c = useThemeColors();
  const go = (pathname: "/voice" | "/receipt" | "/quick") => router.replace({ pathname, params: groupId ? { groupId } : {} });
  return (
    <ScrollView className="bg-background" contentContainerStyle={{ ...readable, paddingTop: 8, paddingBottom: insets.bottom + 32 }}>
      <OfflineBanner />
      <ListRow leading={<Icon name="mic" android="mic" size={24} color={c.primary} />} title="Speak it" detail="Say it the way you'd tell a friend" chevron onPress={() => go("/voice")} />
      <ListRow leading={<Icon name="camera" android="photo_camera" size={24} color={c.primary} />} title="Photo of a bill" detail="Take a photo or choose one" chevron onPress={() => go("/receipt")} />
      <ListRow leading={<Icon name="square.and.pencil" size={24} color={c.primary} />} title="Type it" detail="Write it, or fill in the form" chevron last onPress={() => go("/quick")} />
      <View className="px-margin pt-group">
        <Text className="text-[13px] leading-[18px] text-muted-foreground">Whatever you speak or photograph comes back as a draft for you to check. Nothing is saved until you confirm it.</Text>
      </View>
    </ScrollView>
  );
}
