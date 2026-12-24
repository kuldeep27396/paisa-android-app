import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DateField, Toggle } from "@/components/native";
import { Avatar, Field, Icon } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { tick } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import * as svc from "@/lib/paisa/services";
import { act, actWith, getDb, useDb } from "@/lib/paisa/store";
import { useT } from "@/lib/i18n";
import { addDaysIso, parseIsoDate, todayIso, toIsoDate } from "@/lib/paisa/utils/date";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

const EMOJIS = ["🏠", "✈️", "🍽️", "🎉", "🛒", "🏖️", "💼", "🚗", "🎬", "⚽", "❤️", "👥"];

export default function GroupEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const db = useDb();
  const insets = useSafeAreaInsets();
  const c = useThemeColors();
  const existing = id ? svc.groupById(db, id) : undefined;
  const meId = db.settings.meId ?? "";
  const [name, setName] = useState(() => (id ? svc.groupById(getDb(), id)?.name ?? "" : ""));
  const [emoji, setEmoji] = useState(() => (id ? svc.groupById(getDb(), id)?.emoji ?? "👥" : "🏠"));
  const [picked, setPicked] = useState<string[]>([meId]);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const t = useT();
  const [trip, setTrip] = useState(() => !!(id && svc.groupById(getDb(), id)?.tripStart));
  const [tripStart, setTripStart] = useState(() => (id && svc.groupById(getDb(), id)?.tripStart) || todayIso());
  const [tripEnd, setTripEnd] = useState(() => (id && svc.groupById(getDb(), id)?.tripEnd) || addDaysIso(todayIso(), 2));
  const ready = name.trim().length > 0 && picked.length > 0;

  const addNew = () => {
    if (!newName.trim()) return;
    const { person } = actWith((current) => svc.addPerson(current, { name: newName }));
    setPicked((prev) => [...prev, person.id]);
    setNewName("");
  };

  const save = () => {
    const dates = trip ? { tripStart, tripEnd } : { tripStart: null, tripEnd: null };
    try {
      if (existing) {
        act((current) => svc.updateGroup(current, existing.id, { name, emoji, ...dates }));
        router.back();
      } else {
        if (trip && tripEnd < tripStart) throw new svc.RuleError("The last day of the trip is before the first");
        const { group } = actWith((current) => svc.createGroup(current, { name, emoji, memberIds: picked }));
        act((current) => svc.updateGroup(current, group.id, dates));
        router.replace({ pathname: "/group/[id]", params: { id: group.id } });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Stack.Screen options={{ title: t(existing ? "Edit group" : "New group") }} />
      <ScrollView
        className="bg-background"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ ...readable, paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 20 }}
      >
        <Field label="Name" error={error}>
          <Input value={name} onChangeText={setName} placeholder="Flat, Goa trip, Office lunch" autoCapitalize="words" autoFocus={!existing} className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Icon">
          <View className="flex-row flex-wrap gap-stack">
            {EMOJIS.map((option) => (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityState={{ selected: option === emoji }}
                accessibilityLabel={`Icon ${option}`}
                onPress={() => {
                  tick();
                  setEmoji(option);
                }}
                className={cn("h-[48px] w-[48px] items-center justify-center rounded-control", option === emoji ? "bg-primary" : "bg-secondary active:bg-border")}
              >
                <Text className="text-[22px] leading-[28px]">{option}</Text>
              </Pressable>
            ))}
          </View>
        </Field>

        <View className="gap-stack">
          <Toggle label="This is a trip" detail="Adds dates and a total per person" value={trip} onChange={setTrip} />
          {trip ? (
            <>
              <DateField label="First day" value={parseIsoDate(tripStart)} onChange={(next) => setTripStart(toIsoDate(next))} />
              <DateField label="Last day" value={parseIsoDate(tripEnd)} onChange={(next) => setTripEnd(toIsoDate(next))} />
            </>
          ) : null}
        </View>

        {!existing ? (
          <Field label="Who is in it?">
            <View>
              {svc.people(db).map((person) => {
                const on = picked.includes(person.id);
                return (
                  <Pressable
                    key={person.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on, disabled: person.isMe }}
                    accessibilityLabel={person.name}
                    disabled={person.isMe}
                    onPress={() => setPicked((prev) => (on ? prev.filter((p) => p !== person.id) : [...prev, person.id]))}
                    className="min-h-[52px] flex-row items-center gap-item active:opacity-60"
                  >
                    <Avatar person={person} size={32} />
                    <Text className="flex-1 text-[17px] leading-[22px] text-foreground">{person.isMe ? `${person.name} (you)` : person.name}</Text>
                    <Icon name={on ? "checkmark.circle.fill" : "circle"} size={24} color={on ? c.primary : c.mutedForeground} />
                  </Pressable>
                );
              })}
            </View>
            <View className="flex-row items-center gap-stack">
              <Input value={newName} onChangeText={setNewName} placeholder="Add someone new" autoCapitalize="words" onSubmitEditing={addNew} returnKeyType="done" className="min-h-[52px] flex-1 text-[17px]" />
              <Button variant="tinted" onPress={addNew} disabled={!newName.trim()} className={newName.trim() ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
                Add
              </Button>
            </View>
          </Field>
        ) : (
          <Text className="text-[13px] leading-[18px] text-muted-foreground">Add or remove people from the group's Members tab.</Text>
        )}

        <Button onPress={save} disabled={!ready} className={ready ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
          {existing ? "Save changes" : "Create group"}
        </Button>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
