import { useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Field, ListRow, Sheet } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { readable } from "@/lib/layout";
import type { Category } from "@/lib/paisa/domain/types";
import * as svc from "@/lib/paisa/services";
import { act, useDb } from "@/lib/paisa/store";

export default function Categories() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("");
  const [error, setError] = useState<string | null>(null);
  const list = svc.categories(db);
  const current = editing && editing !== "new" ? editing : null;
  const blocker = current ? svc.categoryBlocker(db, current.id) : null;

  const open = (target: Category | "new") => {
    setEditing(target);
    setName(target === "new" ? "" : target.name);
    setEmoji(target === "new" ? "" : target.emoji);
    setError(null);
  };
  const save = () => {
    try {
      act((d) => (current ? svc.updateCategory(d, current.id, { name, emoji }) : svc.addCategory(d, { name, emoji })));
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={list}
        keyExtractor={(category) => category.id}
        renderItem={({ item, index }) => (
          <ListRow
            leading={<Text className="text-[24px] leading-[30px]">{item.emoji}</Text>}
            title={item.name}
            detail={item.isCustom ? "Yours" : undefined}
            chevron
            last={index === list.length - 1}
            onPress={() => open(item)}
          />
        )}
        ListFooterComponent={
          <View className="px-margin pt-group">
            <Button variant="tinted" className="min-h-[52px]" onPress={() => open("new")}>
              Add a category
            </Button>
          </View>
        }
        contentContainerStyle={{ ...readable, paddingTop: 8, paddingBottom: insets.bottom + 32 }}
      />
      <Sheet open={!!editing} onClose={() => setEditing(null)} title={current ? "Edit category" : "New category"}>
        <Field label="Name" error={error}>
          <Input value={name} onChangeText={setName} placeholder="Gym, Coffee, Kids" autoCapitalize="words" autoFocus={!current} className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Emoji">
          <Input value={emoji} onChangeText={setEmoji} placeholder="🧾" maxLength={4} className="min-h-[52px] text-[22px]" />
        </Field>
        <Button onPress={save} disabled={!name.trim()} className={name.trim() ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
          Save
        </Button>
        {current ? (
          blocker ? (
            <Text className="text-[13px] leading-[18px] text-muted-foreground">Can't be deleted. {blocker}</Text>
          ) : (
            <Button
              variant="ghost"
              onPress={() => {
                act((d) => svc.deleteCategory(d, current.id));
                setEditing(null);
                toast.show({ message: `${current.name} deleted` });
              }}
            >
              Delete this category
            </Button>
          )
        ) : null}
      </Sheet>
    </View>
  );
}
