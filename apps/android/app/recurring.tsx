import { useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ListRow, Sheet, shortDate, useMoney } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { readable } from "@/lib/layout";
import type { Frequency } from "@/lib/paisa/domain/types";
import { deleteRecurring, nextRecurringDate, recurringList, setRecurringPaused } from "@/lib/paisa/extras";
import * as svc from "@/lib/paisa/services";
import { act, useDb } from "@/lib/paisa/store";
import { todayIso } from "@/lib/paisa/utils/date";

const EVERY: Record<Frequency, string> = { weekly: "Every week", monthly: "Every month", yearly: "Every year" };

export default function RecurringScreen() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const money = useMoney();
  const toast = useToast();
  const [openId, setOpenId] = useState<string | null>(null);
  const list = recurringList(db);
  const open = list.find((r) => r.id === openId);

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={list}
        keyExtractor={(r) => r.id}
        renderItem={({ item, index }) => (
          <ListRow
            title={item.description}
            detail={`${EVERY[item.frequency]} · ${svc.groupById(db, item.groupId)?.name ?? ""} · ${item.paused ? "Paused" : `Next on ${shortDate(nextRecurringDate(item))}`}`}
            trailing={<Text className="text-[17px] font-semibold leading-[22px] text-foreground" style={{ fontVariant: ["tabular-nums"] }}>{money(item.amountPaise)}</Text>}
            chevron
            last={index === list.length - 1}
            onPress={() => setOpenId(item.id)}
          />
        )}
        ListEmptyComponent={
          <View className="gap-stack px-margin pt-group">
            <Text accessibilityRole="header" className="text-center text-[22px] font-bold leading-[28px] text-foreground">Nothing repeats yet</Text>
            <Text className="text-center text-[15px] leading-[20px] text-muted-foreground">
              When you add rent, wifi or a subscription, choose Weekly, Monthly or Yearly under Repeat. Paisa then writes it for you each time.
            </Text>
          </View>
        }
        contentContainerStyle={{ ...readable, paddingTop: 8, paddingBottom: insets.bottom + 32 }}
      />
      <Sheet open={!!open} onClose={() => setOpenId(null)} title={open?.description ?? ""}>
        {open ? (
          <>
            <Text className="text-[17px] leading-[22px] text-foreground">
              {`${money(open.amountPaise)} · ${EVERY[open.frequency]} · ${open.paused ? "Paused" : `Next on ${shortDate(nextRecurringDate(open))}`}`}
            </Text>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">
              {open.paused ? "Resuming starts from today. The ones missed while paused are not added." : "It is written on the day it is due, the next time you open Paisa."}
            </Text>
            <Button
              variant="tinted"
              className="min-h-[52px]"
              onPress={() => {
                act((current) => setRecurringPaused(current, open.id, !open.paused, todayIso()));
                setOpenId(null);
              }}
            >
              {open.paused ? "Resume" : "Pause"}
            </Button>
            <Button
              variant="ghost"
              className="min-h-[52px]"
              onPress={() => {
                const gone = open;
                act((current) => deleteRecurring(current, gone.id));
                setOpenId(null);
                toast.show({ message: "Stopped repeating", action: { label: "Undo", onPress: () => act((current) => ({ ...current, recurring: [...current.recurring, gone] })) } });
              }}
            >
              Stop repeating
            </Button>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">Expenses it has already written stay where they are.</Text>
          </>
        ) : null}
      </Sheet>
    </View>
  );
}
