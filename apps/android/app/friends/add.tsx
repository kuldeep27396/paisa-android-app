import { router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type Svg from "react-native-svg";

import { Field, SectionTitle, shortDate } from "@/components/paisa/kit";
import { QrCode } from "@/components/paisa/QrCode";
import { DemoNote, LoadError, OfflineBanner, Skeleton, useLoad } from "@/components/paisa/remote";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { copyText } from "@/lib/device/clipboard";
import { canShareImage, shareImage } from "@/lib/device/files";
import { shareMessage } from "@/lib/device/upi";
import { readable } from "@/lib/layout";
import * as svc from "@/lib/paisa/services";
import { isGuest, linkFriend } from "@/lib/paisa/social";
import { act, useDb } from "@/lib/paisa/store";
import { useSession } from "@/lib/session";
import { api, messageOf, type FriendRequest, type Invite, type LookupUser } from "@/services/api";
import { lookupKind } from "@/services/config";

/**
 * Three ways to reach someone, and none of them is a list of users to browse:
 * an invite link or QR code, an exact @username, email or phone, and answering requests.
 */
export default function AddFriend() {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const db = useDb();
  const insets = useSafeAreaInsets();
  const session = useSession();
  const toast = useToast();
  const svgRef = useRef<Svg | null>(null);
  const group = groupId ? svc.groupById(db, groupId) : undefined;

  const [invite, setInvite] = useState<Invite | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteNote, setInviteNote] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState<LookupUser | "nobody" | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const requests = useLoad<FriendRequest[]>(() => (session ? api.listRequests() : Promise.resolve([])), session?.user.id ?? "signed-out");

  if (!session) {
    return (
      <View className="flex-1 gap-inset bg-background px-margin pt-group" style={readable}>
        <Text className="text-[17px] leading-[22px] text-foreground">Adding friends needs an account, so that they can find you and you can find them.</Text>
        <Text className="text-[15px] leading-[20px] text-muted-foreground">You can still split with anyone without one: add them as a guest by name from the Friends tab.</Text>
        <Button className="min-h-[52px]" onPress={() => router.push("/sign-in")}>
          Sign in or create account
        </Button>
      </View>
    );
  }

  const makeInvite = async () => {
    setInviteBusy(true);
    setInviteNote(null);
    try {
      const members = group ? svc.groupMembers(db, group.id) : [];
      setInvite(await api.createInvite({
        kind: group ? "group" : "friend", groupId: group?.id ?? null, groupName: group?.name ?? null,
        guestSlots: members.filter(isGuest).map((p) => ({ id: p.id, name: p.name })), memberCount: group ? members.length : null,
      }));
    } catch (e) {
      setInviteNote(messageOf(e));
    } finally {
      setInviteBusy(false);
    }
  };

  const inviteText = invite ? `${session.user.displayName} invited you to ${group ? `join "${group.name}" on Paisa` : "be friends on Paisa"}. Open this link: ${invite.url}` : "";
  const shareLink = async () => {
    if (!(await shareMessage(inviteText))) setInviteNote("Sending works in the installed app. Copy the link instead.");
  };
  const copyLink = async () => {
    if (invite) setInviteNote((await copyText(invite.url)) ? "Link copied." : "Copying is not available here. Press and hold the link to copy it.");
  };
  const shareQr = () => {
    svgRef.current?.toDataURL((base64) => {
      shareImage("paisa-invite.png", base64).catch(() => setInviteNote("The code could not be shared. Send the link instead."));
    }, { width: 720, height: 720 });
  };

  const find = async () => {
    setFound(null);
    setLookupError(null);
    if (!lookupKind(query)) return setLookupError("Enter a whole @username, email address or phone number.");
    setFinding(true);
    try {
      setFound((await api.lookupUser(query)) ?? "nobody");
    } catch (e) {
      setLookupError(messageOf(e));
    } finally {
      setFinding(false);
    }
  };

  const list = requests.load.state === "ready" ? requests.load.data : [];
  const run = async (id: string, work: () => Promise<FriendRequest[]>) => {
    setActing(id);
    try {
      requests.set(await work());
    } catch (e) {
      toast.show({ message: messageOf(e), symbol: "exclamationmark.triangle" });
    } finally {
      setActing(null);
    }
  };
  const sendRequest = (person: LookupUser) =>
    run(person.userId, async () => {
      const made = await api.sendFriendRequest(person.userId);
      setFound(null);
      setQuery("");
      toast.show({ message: `Request sent to ${person.displayName}` });
      return [...list, made];
    });
  const answer = (request: FriendRequest, choice: "accept" | "decline" | "block") =>
    run(request.id, async () => {
      const friend = await api.answerRequest(request.id, choice);
      if (friend) {
        act((current) => linkFriend(current, friend).db);
        toast.show({ message: `You and ${friend.displayName} are now friends` });
      }
      return list.filter((r) => r.id !== request.id);
    });
  const cancel = (request: FriendRequest) =>
    run(request.id, async () => {
      await api.cancelRequest(request.id);
      return list.filter((r) => r.id !== request.id);
    });

  const header = (
    <View>
      <OfflineBanner />
      <View className="gap-inset px-margin pt-stack">
        <DemoNote>Demo mode: no server is connected yet. Links can be made but not opened by anyone else, and the only people to find are @meera_demo and @arjun_demo.</DemoNote>
      </View>

      <SectionTitle>{group ? `Invite to ${group.name}` : "Invite with a link"}</SectionTitle>
      <View className="gap-inset px-margin">
        {invite ? (
          <>
            <QrCode value={invite.url} svgRef={svgRef} label="QR code of your invite link" />
            <Text raw selectable className="text-center text-[15px] leading-[20px] text-foreground">{invite.url}</Text>
            <Text className="text-center text-[13px] leading-[18px] text-muted-foreground">{`Works until ${shortDate(invite.expiresAt.slice(0, 10))}, for anyone you send it to.`}</Text>
            <Button className="min-h-[52px]" onPress={shareLink}>
              Send the link
            </Button>
            <View className="flex-row gap-stack">
              <Button variant="tinted" className="min-h-[44px] flex-1" onPress={copyLink}>
                Copy link
              </Button>
              {canShareImage ? (
                <Button variant="tinted" className="min-h-[44px] flex-1" onPress={shareQr}>
                  Share the QR code
                </Button>
              ) : null}
            </View>
          </>
        ) : (
          <>
            <Text className="text-[15px] leading-[20px] text-muted-foreground">
              {group ? "Whoever opens the link can join this group, and take over a guest's place if they are one of them." : "Whoever opens the link can become your friend. It stops working after a week."}
            </Text>
            <Button className={inviteBusy ? "min-h-[52px] opacity-40" : "min-h-[52px]"} disabled={inviteBusy} onPress={makeInvite}>
              {inviteBusy ? "Making the link…" : "Make an invite link"}
            </Button>
          </>
        )}
        {inviteNote ? <Text className="text-[13px] leading-[18px] text-muted-foreground">{inviteNote}</Text> : null}
      </View>

      {group ? null : (
        <>
          <SectionTitle>Find someone</SectionTitle>
          <View className="gap-inset px-margin">
            <Field label="Their @username, email or phone" error={lookupError}>
              <Input value={query} onChangeText={setQuery} placeholder="@username" autoCapitalize="none" autoCorrect={false} returnKeyType="search" onSubmitEditing={find} accessibilityLabel="Their @username, email or phone" className="min-h-[52px] text-[17px]" />
            </Field>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">It has to match exactly. Paisa has no list of people to browse or search.</Text>
            <Button variant="tinted" className={finding || !query.trim() ? "min-h-[52px] opacity-40" : "min-h-[52px]"} disabled={finding || !query.trim()} onPress={find}>
              {finding ? "Looking…" : "Find"}
            </Button>
            {found === "nobody" ? <Text className="text-[15px] leading-[20px] text-foreground">Nobody has exactly that @username, email or phone. Send them an invite link instead.</Text> : null}
            {found && found !== "nobody" ? (
              <View className="gap-stack rounded-control border border-border bg-card px-inset py-item">
                <Text raw className="text-[17px] font-semibold leading-[22px] text-foreground">{found.displayName}</Text>
                {found.username ? <Text raw className="text-[15px] leading-[20px] text-muted-foreground">{`@${found.username}`}</Text> : null}
                <Button className="min-h-[44px]" disabled={acting !== null} onPress={() => sendRequest(found)}>
                  Send friend request
                </Button>
              </View>
            ) : null}
          </View>
          <SectionTitle>Requests</SectionTitle>
          {requests.load.state === "loading" ? <Skeleton rows={2} /> : null}
          {requests.load.state === "error" ? <LoadError message={requests.load.message} onRetry={requests.retry} /> : null}
          {requests.load.state === "ready" && list.length === 0 ? (
            <Text className="px-margin text-[15px] leading-[20px] text-muted-foreground">No requests waiting. When someone asks to be your friend, it shows here.</Text>
          ) : null}
        </>
      )}
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <FlatList
        className="bg-background"
        data={group ? [] : list}
        keyExtractor={(request) => request.id}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header}
        renderItem={({ item }) => (
          <View className="gap-stack px-margin py-stack">
            <Text raw className="text-[17px] leading-[22px] text-foreground">{item.user.displayName}</Text>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">{item.direction === "incoming" ? "Wants to be your friend" : "Waiting for their answer"}</Text>
            {item.direction === "incoming" ? (
              <View className="flex-row gap-stack">
                <Button className="min-h-[44px] flex-1" disabled={acting !== null} onPress={() => answer(item, "accept")}>
                  Accept
                </Button>
                <Button variant="tinted" className="min-h-[44px]" disabled={acting !== null} onPress={() => answer(item, "decline")}>
                  Decline
                </Button>
                <Button variant="ghost" className="min-h-[44px]" disabled={acting !== null} onPress={() => answer(item, "block")}>
                  Block
                </Button>
              </View>
            ) : (
              <Button variant="tinted" className="min-h-[44px] self-start" disabled={acting !== null} onPress={() => cancel(item)}>
                Cancel request
              </Button>
            )}
          </View>
        )}
        contentContainerStyle={{ ...readable, paddingBottom: insets.bottom + 32 }}
      />
    </KeyboardAvoidingView>
  );
}
