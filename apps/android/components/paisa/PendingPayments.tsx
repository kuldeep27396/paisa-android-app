import { View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { success } from "@/lib/haptics";
import * as svc from "@/lib/paisa/services";
import { answerReceived, payerSaysPaid, pendingPayments } from "@/lib/paisa/social";
import { act, useDb } from "@/lib/paisa/store";

import { useMoney } from "./kit";

/**
 * Payments that are written down but not settled: ones made to me that I have to confirm, ones I started
 * and never answered, and ones waiting on a friend. Shown on Home and at the top of a group.
 */
export function PendingPayments({ groupId }: { groupId?: string }) {
  const db = useDb();
  const money = useMoney();
  const toast = useToast();
  const { toConfirm, unanswered, waiting } = pendingPayments(db, groupId);
  if (toConfirm.length + unanswered.length + waiting.length === 0) return null;
  const nameOf = (id: string) => db.people.find((p) => p.id === id)?.name ?? "Someone";
  const groupOf = (id: string) => svc.groupById(db, id)?.name ?? "";
  const card = "gap-stack rounded-control border border-border bg-card px-inset py-item";
  const body = "text-[15px] leading-[20px] text-foreground";

  return (
    <View className="mx-margin mt-stack gap-stack">
      {toConfirm.map((s) => (
        <View key={s.id} className={card}>
          <Text className={body}>{`${nameOf(s.fromPersonId)} says they paid you ${money(s.amountPaise)} in ${groupOf(s.groupId)}. Check your bank before you answer.`}</Text>
          {s.utr ? <Text selectable className="text-[13px] leading-[18px] text-muted-foreground">{`UPI reference ${s.utr}`}</Text> : null}
          <View className="flex-row gap-stack">
            <Button
              className="min-h-[44px] flex-1"
              onPress={() => {
                act((current) => answerReceived(current, s.id, true));
                success();
                toast.show({ message: `Payment from ${nameOf(s.fromPersonId)} confirmed` });
              }}
            >
              Confirm payment received
            </Button>
            <Button variant="tinted" className="min-h-[44px]" onPress={() => act((current) => answerReceived(current, s.id, false))}>
              Not received
            </Button>
          </View>
        </View>
      ))}
      {unanswered.map((s) => (
        <View key={s.id} className={card}>
          <Text className={body}>{`Did your payment of ${money(s.amountPaise)} to ${nameOf(s.toPersonId)} go through? It is not counted until you say so.`}</Text>
          <View className="flex-row gap-stack">
            <Button className="min-h-[44px] flex-1" onPress={() => act((current) => payerSaysPaid(current, [s.id]))}>
              Yes, I paid
            </Button>
            <Button variant="tinted" className="min-h-[44px]" onPress={() => act((current) => svc.deleteSettlement(current, s.id))}>
              No
            </Button>
          </View>
        </View>
      ))}
      {waiting.map((s) => (
        <View key={s.id} className={card}>
          <Text className={body}>{`Waiting for ${nameOf(s.toPersonId)} to confirm they received ${money(s.amountPaise)}. Your balance changes when they do.`}</Text>
          <Button variant="ghost" className="min-h-[44px] self-start" onPress={() => act((current) => svc.deleteSettlement(current, s.id))}>
            I didn't pay after all
          </Button>
        </View>
      ))}
    </View>
  );
}
