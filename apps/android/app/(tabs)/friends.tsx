import { router } from "expo-router";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTabBarClearance } from "@/components/floating-tab-bar";
import { Avatar, ListRow, StatusScrim, useMoney, useTone } from "@/components/paisa/kit";
import { OfflineBanner } from "@/components/paisa/remote";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { readable } from "@/lib/layout";
import * as svc from "@/lib/paisa/services";
import { isGuest } from "@/lib/paisa/social";
import { useDb } from "@/lib/paisa/store";

/** Everyone I split with: friends who use Paisa, and guests I added by name. */
export default function Friends() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const money = useMoney();
  const t = useTone();
  const net = new Map(svc.totalsForMe(db).friends.map((f) => [f.personId, f.netPaise]));
  const list = svc.people(db)
    .filter((p) => !p.isMe)
    .sort((a, b) => Math.abs(net.get(b.id) ?? 0) - Math.abs(net.get(a.id) ?? 0) || a.name.localeCompare(b.name));

  const header = (
    <View>
      <Text accessibilityRole="header" className="px-margin pb-item text-[34px] font-bold leading-[41px] tracking-tight text-foreground">
        Friends
      </Text>
      <OfflineBanner />
      <View className="flex-row gap-stack px-margin pb-item pt-stack">
        <Button className="min-h-[44px] flex-1" onPress={() => router.push("/friends/add")}>
          Add friend
        </Button>
        <Button variant="tinted" className="min-h-[44px] flex-1" onPress={() => router.push("/people")}>
          Add a guest
        </Button>
      </View>
    </View>
  );

  const empty = (
    <View className="gap-stack px-margin pt-group">
      <Text className="text-[17px] leading-[22px] text-foreground">Nobody here yet.</Text>
      <Text className="text-[15px] leading-[20px] text-muted-foreground">
        Add a friend with an invite link, or add a guest by name alone to start splitting straight away. A guest can join later and take over their place.
      </Text>
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={list}
        keyExtractor={(person) => person.id}
        renderItem={({ item, index }) => {
          const owed = net.get(item.id) ?? 0;
          const kind = isGuest(item) ? "Guest" : item.username ? `On Paisa · @${item.username}` : "On Paisa";
          return (
            <ListRow
              leading={<Avatar person={item} />}
              title={item.name}
              detail={kind}
              trailing={
                owed !== 0 ? (
                  <View className="items-end">
                    <Text className="text-[17px] font-semibold leading-[22px]" style={{ fontVariant: ["tabular-nums"], color: owed > 0 ? t.owed : t.owe }}>{money(Math.abs(owed))}</Text>
                    <Text className="text-[13px] leading-[18px] text-muted-foreground">{owed > 0 ? "owes you" : "you owe"}</Text>
                  </View>
                ) : (
                  <Text className="text-[15px] text-muted-foreground">settled up</Text>
                )
              }
              chevron
              last={index === list.length - 1}
              accessibilityLabel={`${item.name}, ${kind}, ${owed > 0 ? `owes you ${money(owed)}` : owed < 0 ? `you owe ${money(-owed)}` : "settled up"}`}
              onPress={() => router.push({ pathname: "/friend/[id]", params: { id: item.id } })}
            />
          );
        }}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={{ ...readable, paddingTop: insets.top + 12, paddingBottom: clearance + 96 }}
      />
      <StatusScrim />
    </View>
  );
}
