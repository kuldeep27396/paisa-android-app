import { Redirect, router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { UpiSheet } from "@/components/paisa/UpiSheet";
import { Avatar, Field, ListRow, SectionTitle, Sheet, useMoney, useTone } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast, useToastClearance } from "@/components/ui/Toast";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import type { Debt } from "@/lib/paisa/domain/types";
import { friendView, settleFriend, undoSettlements } from "@/lib/paisa/extras";
import * as svc from "@/lib/paisa/services";
import { act, actWith, useDb } from "@/lib/paisa/store";
import { todayIso } from "@/lib/paisa/utils/date";
import { useSession } from "@/lib/session";
import { useThemeColors } from "@/lib/theme";
import { api, messageOf } from "@/services/api";

/** Where things stand with one person across every group, and one payment to settle the lot. */
export default function FriendScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const insets = useSafeAreaInsets();
  const money = useMoney();
  const t = useTone();
  const c = useThemeColors();
  const toast = useToast();
  useToastClearance(76);
  const [upi, setUpi] = useState<Debt | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const session = useSession();

  const person = svc.people(db).find((p) => p.id === id);
  const meId = db.settings.meId ?? "";
  if (!person || person.isMe) return <Redirect href="/" />;

  const view = friendView(db, id);
  const owesMe = view.netPaise > 0;
  const total = Math.abs(view.netPaise);
  const debt: Debt | null = view.netPaise === 0 ? null : { fromPersonId: owesMe ? id : meId, toPersonId: owesMe ? meId : id, amountPaise: total };
  const canUpi = db.settings.currencyCode === "INR";
  const linkedUserId = person.linkedUserId ?? null;
  const blocked = linkedUserId !== null && (db.settings.blockedUserIds ?? []).includes(linkedUserId);

  const toggleBlock = async () => {
    if (!linkedUserId) return;
    if (!session) {
      toast.show({ message: "Sign in to block this person." });
      return;
    }
    setBusy(true);
    try {
      if (blocked) await api.unblockFriend(linkedUserId);
      else await api.blockFriend(linkedUserId);
      act((current) =>
        svc.updateSettings(current, {
          blockedUserIds: blocked
            ? (current.settings.blockedUserIds ?? []).filter((id) => id !== linkedUserId)
            : [...new Set([...(current.settings.blockedUserIds ?? []), linkedUserId])],
        }),
      );
      toast.show({ message: blocked ? "Unblocked. They can contact you again." : "Blocked. They cannot send you requests or invites now." });
    } catch (e) {
      toast.show({ message: messageOf(e) });
    } finally {
      setBusy(false);
    }
  };

  const sendReport = async () => {
    if (!linkedUserId) return;
    if (!session) {
      toast.show({ message: "Sign in to report this person." });
      return;
    }
    setBusy(true);
    try {
      await api.report({ targetUserId: linkedUserId, kind: "user", referenceId: person.id, details: details.trim() || null });
      setReportOpen(false);
      setDetails("");
      toast.show({ message: "Report sent. We'll review it." });
    } catch (e) {
      toast.show({ message: messageOf(e) });
    } finally {
      setBusy(false);
    }
  };

  const markSettled = () => {
    try {
      const { settlementIds } = actWith((current) => settleFriend(current, id, todayIso(), null));
      success();
      toast.show({ message: `Settled up with ${person.name}`, action: { label: "Undo", onPress: () => act((current) => undoSettlements(current, settlementIds)) } });
    } catch (e) {
      toast.show({ message: e instanceof Error ? e.message : "That could not be saved" });
    }
  };

  const header = (
    <View>
      <View className="items-center gap-stack px-margin pb-item pt-inset">
        <Avatar person={person} size={64} />
        <Text className="text-[13px] leading-[18px] text-muted-foreground">
          {view.netPaise === 0 ? "Across all groups" : owesMe ? `${person.name} owes you` : `You owe ${person.name}`}
        </Text>
        <Text className="text-[34px] font-bold leading-[41px] tracking-tight" style={{ fontVariant: ["tabular-nums"], color: view.netPaise === 0 ? c.foreground : owesMe ? t.owed : t.owe }}>
          {view.netPaise === 0 ? "All settled" : money(total)}
        </Text>
        {person.upiId ? <Text raw className="text-[13px] leading-[18px] text-muted-foreground">{person.upiId}</Text> : null}
      </View>
      {view.groups.length > 0 ? <SectionTitle>By group</SectionTitle> : null}
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: person.name }} />
      <FlatList
        data={view.groups}
        keyExtractor={(entry) => entry.groupId}
        renderItem={({ item, index }) => {
          const group = svc.groupById(db, item.groupId);
          return (
            <ListRow
              title={`${group?.emoji ?? ""} ${group?.name ?? ""}`.trim()}
              detail={item.netPaise > 0 ? "owes you" : "you owe"}
              trailing={
                <Text className="text-[17px] font-semibold leading-[22px]" style={{ fontVariant: ["tabular-nums"], color: item.netPaise > 0 ? t.owed : t.owe }}>
                  {money(Math.abs(item.netPaise))}
                </Text>
              }
              chevron
              last={index === view.groups.length - 1}
              onPress={() => router.push({ pathname: "/group/[id]", params: { id: item.groupId } })}
            />
          );
        }}
        ListHeaderComponent={header}
        ListEmptyComponent={<Text className="px-margin pt-item text-center text-[17px] leading-[22px] text-muted-foreground">Nothing is owed either way.</Text>}
        contentContainerStyle={{ ...readable, paddingBottom: 32 }}
      />
      {linkedUserId ? (
        <View className="flex-row gap-inset px-margin py-stack">
          <Button variant="ghost" className="min-h-[44px] flex-1" onPress={() => setReportOpen(true)}>
            Report
          </Button>
          <Button variant="ghost" className="min-h-[44px] flex-1" disabled={busy} onPress={() => void toggleBlock()}>
            {blocked ? "Unblock" : "Block"}
          </Button>
        </View>
      ) : null}
      <Sheet open={reportOpen} onClose={() => setReportOpen(false)} title={`Report ${person.name}`}>
        <Text className="text-[17px] leading-[22px] text-foreground">
          Your report goes to the owner of Paisa for review. Your records and messages are not attached — only what you write here.
        </Text>
        <Field label="What happened? (optional)">
          <Input
            value={details}
            onChangeText={setDetails}
            placeholder="What happened?"
            multiline
            numberOfLines={4}
            textAlignVertical="top"
            accessibilityLabel="What happened"
            className="min-h-[96px] text-[17px]"
          />
        </Field>
        <Button className="min-h-[52px]" disabled={busy} onPress={() => void sendReport()}>
          {busy ? "Sending…" : "Send report"}
        </Button>
        <Button variant="ghost" className="min-h-[44px]" onPress={() => setReportOpen(false)}>
          Cancel
        </Button>
      </Sheet>
      {debt ? (
        <View className="gap-stack border-t-hairline border-border bg-background px-margin pt-item" style={{ paddingBottom: insets.bottom + 12 }}>
          {canUpi ? (
            <Button className="min-h-[52px]" onPress={() => setUpi(debt)}>
              {owesMe ? `Request ${money(total)} on UPI` : `Pay ${money(total)} with UPI`}
            </Button>
          ) : null}
          <Button variant="tinted" className="min-h-[52px]" onPress={markSettled}>
            Mark as settled
          </Button>
        </View>
      ) : null}
      <UpiSheet debt={upi} groupId="" groupName="our shared expenses" allGroups onClose={() => setUpi(null)} onRecordManually={markSettled} />
    </View>
  );
}
