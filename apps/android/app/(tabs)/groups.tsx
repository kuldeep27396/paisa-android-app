import { router } from "expo-router";
import { FlatList, RefreshControl, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTabBarClearance } from "@/components/floating-tab-bar";
import { ListRow, StatusScrim, useMoney, useTone } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import type { Group } from "@/lib/paisa/domain/types";
import * as svc from "@/lib/paisa/services";
import { useDb } from "@/lib/paisa/store";
import { readable } from "@/lib/layout";
import { usePullToSync } from "@/lib/sync";
import { useThemeColors } from "@/lib/theme";

export default function Groups() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const money = useMoney();
  const t = useTone();
  const c = useThemeColors();
  const pull = usePullToSync();
  const meId = db.settings.meId ?? "";
  const all = svc.groups(db);
  const rows = [...all.filter((g) => !g.archived), ...all.filter((g) => g.archived)];
  const firstArchived = rows.findIndex((g) => g.archived);

  const renderGroup = ({ item, index }: { item: Group; index: number }) => {
    const net = svc.groupBalances(db, item.id).net[meId] ?? 0;
    const count = svc.groupMembers(db, item.id).length;
    return (
      <View>
        {index === firstArchived ? (
          <Text accessibilityRole="header" className="mb-stack mt-group px-margin text-[22px] font-bold leading-[28px] text-foreground">
            Archived
          </Text>
        ) : null}
        <ListRow
          leading={<Text className="text-[26px] leading-[32px]">{item.emoji ?? "👥"}</Text>}
          title={item.name}
          detail={count === 1 ? "Just you" : `${count} people`}
          trailing={
            <Text
              className="text-[15px] leading-[20px] text-muted-foreground"
              style={net !== 0 ? { color: net > 0 ? t.owed : t.owe, fontVariant: ["tabular-nums"] } : undefined}
            >
              {net > 0 ? `owed ${money(net)}` : net < 0 ? `owe ${money(-net)}` : "settled"}
            </Text>
          }
          chevron
          last={index === rows.length - 1 || index + 1 === firstArchived}
          onPress={() => router.push({ pathname: "/group/[id]", params: { id: item.id } })}
        />
      </View>
    );
  };

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={rows}
        keyExtractor={(group) => group.id}
        renderItem={renderGroup}
        ListHeaderComponent={
          <Text accessibilityRole="header" className="px-margin pb-item text-[34px] font-bold leading-[41px] tracking-tight text-foreground">
            Groups
          </Text>
        }
        ListFooterComponent={
          <View className="px-margin pt-group">
            <Button variant="tinted" className="min-h-[52px]" onPress={() => router.push("/group/edit")}>
              New group
            </Button>
          </View>
        }
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={c.foreground} colors={[c.foreground]} progressBackgroundColor={c.card} progressViewOffset={insets.top} />}
        contentContainerStyle={{ ...readable, paddingTop: insets.top + 12, paddingBottom: clearance + 96 }}
      />
      <StatusScrim />
    </View>
  );
}
