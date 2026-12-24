import { useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar, Field, ListRow, Sheet } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { readable } from "@/lib/layout";
import type { Person } from "@/lib/paisa/domain/types";
import * as svc from "@/lib/paisa/services";
import { act, actWith, useDb } from "@/lib/paisa/store";

export default function People() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [editing, setEditing] = useState<Person | "new" | null>(null);
  const [name, setName] = useState("");
  const [upi, setUpi] = useState("");
  const [error, setError] = useState<string | null>(null);
  const list = svc.people(db);
  const current = editing && editing !== "new" ? editing : null;
  const blocker = current ? svc.personBlocker(db, current.id) : null;

  const open = (target: Person | "new") => {
    setEditing(target);
    setName(target === "new" ? "" : target.name);
    setUpi(target === "new" ? "" : target.upiId ?? "");
    setError(null);
  };
  const save = () => {
    try {
      if (current) act((d) => svc.updatePerson(d, current.id, { name, upiId: upi }));
      else actWith((d) => svc.addPerson(d, { name, upiId: upi }));
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };
  const remove = () => {
    if (!current) return;
    act((d) => svc.deletePerson(d, current.id));
    setEditing(null);
    toast.show({ message: `${current.name} deleted` });
  };

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={list}
        keyExtractor={(person) => person.id}
        renderItem={({ item, index }) => (
          <ListRow
            leading={<Avatar person={item} />}
            title={item.isMe ? `${item.name} (you)` : item.name}
            detail={item.upiId ?? undefined}
            chevron
            last={index === list.length - 1}
            onPress={() => open(item)}
          />
        )}
        ListFooterComponent={
          <View className="px-margin pt-group">
            <Button variant="tinted" className="min-h-[52px]" onPress={() => open("new")}>
              Add a person
            </Button>
          </View>
        }
        contentContainerStyle={{ ...readable, paddingTop: 8, paddingBottom: insets.bottom + 32 }}
      />
      <Sheet open={!!editing} onClose={() => setEditing(null)} title={current ? "Edit person" : "New person"}>
        <Field label="Name" error={error && !error.includes("UPI") ? error : null}>
          <Input value={name} onChangeText={setName} placeholder="Their name" autoCapitalize="words" autoFocus={!current} className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="UPI ID (optional)" error={error?.includes("UPI") ? error : null}>
          <Input value={upi} onChangeText={setUpi} placeholder="name@bank" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" className="min-h-[52px] text-[17px]" />
        </Field>
        <Button onPress={save} disabled={!name.trim()} className={name.trim() ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
          Save
        </Button>
        {current ? (
          blocker ? (
            <Text className="text-[13px] leading-[18px] text-muted-foreground">Can't be deleted. {blocker}</Text>
          ) : (
            <Button variant="ghost" onPress={remove}>
              Delete this person
            </Button>
          )
        ) : null}
      </Sheet>
    </View>
  );
}
