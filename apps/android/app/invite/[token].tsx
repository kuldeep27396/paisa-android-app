import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chip, shortDate } from "@/components/paisa/kit";
import { LoadError, OfflineBanner, Skeleton, useLoad } from "@/components/paisa/remote";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { shareMessage } from "@/lib/device/upi";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { linkFriend } from "@/lib/paisa/social";
import { act } from "@/lib/paisa/store";
import { useSession } from "@/lib/session";
import { api, messageOf, type InvitePreview } from "@/services/api";
import { inviteUrl } from "@/services/config";

/**
 * Where an invite link lands, whether the app was opened by the link or was already open.
 * It shows who is inviting and to what, and accepting needs a sign-in.
 */
export default function InviteScreen() {
  const { token = "" } = useLocalSearchParams<{ token: string }>();
  const insets = useSafeAreaInsets();
  const session = useSession();
  const toast = useToast();
  const { load, retry } = useLoad<InvitePreview>(() => api.getInvite(token), token);
  const [guestId, setGuestId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.claimInvite(token, guestId);
      act((current) => linkFriend(current, result.friend).db);
      success();
      toast.show({ message: `You and ${result.friend.displayName} are now friends` });
      router.replace("/friends");
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView className="bg-background" contentContainerStyle={{ ...readable, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}>
      <OfflineBanner />
      {load.state === "loading" ? <Skeleton rows={2} /> : null}
      {load.state === "error" ? (
        <View>
          <LoadError message={load.message} onRetry={retry} />
          <Button variant="ghost" className="mx-margin min-h-[44px]" onPress={() => router.replace("/")}>
            Go to Home
          </Button>
        </View>
      ) : null}
      {load.state === "ready" ? (
        <View className="gap-inset px-margin">
          <View className="gap-stack">
            <Text raw accessibilityRole="header" className="text-[28px] font-bold leading-[34px] tracking-tight text-foreground">
              {load.data.kind === "group" && load.data.groupName ? load.data.groupName : load.data.inviterName}
            </Text>
            <Text className="text-[17px] leading-[22px] text-foreground">
              {load.data.kind === "group"
                ? `${load.data.inviterName} invited you to join this group on Paisa${load.data.memberCount ? `, with ${load.data.memberCount} ${load.data.memberCount === 1 ? "person" : "people"} in it` : ""}.`
                : `${load.data.inviterName} invited you to be friends on Paisa, so you can split expenses and settle up.`}
            </Text>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">{`This invite works until ${shortDate(load.data.expiresAt.slice(0, 10))}.`}</Text>
          </View>

          {load.data.mine ? (
            <>
              <Text className="text-[15px] leading-[20px] text-muted-foreground">This is your own invite. Send it to the person you want to add; they accept it on their phone.</Text>
              <Button className="min-h-[52px]" onPress={() => void shareMessage(inviteUrl(token))}>
                Send the link
              </Button>
            </>
          ) : !session ? (
            <>
              <Text className="text-[15px] leading-[20px] text-muted-foreground">Sign in to accept. If you are new, creating an account takes a minute.</Text>
              <Button className="min-h-[52px]" onPress={() => router.push({ pathname: "/sign-in", params: { next: `/invite/${token}` } })}>
                Sign in to accept
              </Button>
            </>
          ) : (
            <>
              {load.data.guestSlots.length > 0 ? (
                <View className="gap-stack">
                  <Text className="text-[15px] leading-[20px] text-foreground">Are you one of these people? Pick your name to take over what has already been split with you.</Text>
                  <View className="flex-row flex-wrap gap-stack">
                    {load.data.guestSlots.map((slot) => (
                      <Chip key={slot.id} label={slot.name} selected={guestId === slot.id} onPress={() => setGuestId(slot.id)} />
                    ))}
                    <Chip label="I'm new here" selected={guestId === null} onPress={() => setGuestId(null)} />
                  </View>
                </View>
              ) : null}
              {error ? <Text className="text-[15px] leading-[20px] text-destructive">{error}</Text> : null}
              <Button className={busy ? "min-h-[52px] opacity-40" : "min-h-[52px]"} disabled={busy} onPress={accept}>
                {busy ? "One moment…" : load.data.kind === "group" ? "Join the group" : "Accept"}
              </Button>
            </>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}
