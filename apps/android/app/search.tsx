import { useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ExpenseLine } from "@/components/paisa/lines";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { readable } from "@/lib/layout";
import * as svc from "@/lib/paisa/services";
import { useDb } from "@/lib/paisa/store";
import { normalizeWords } from "@/lib/paisa/utils/text";

export default function Search() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const words = normalizeWords(query);
  // Every typed word has to start a word of the description; deleted expenses are never in the list.
  const results = words.length
    ? svc
        .expenses(db)
        .filter((expense) => {
          const have = normalizeWords(`${expense.description} ${expense.note ?? ""}`);
          return words.every((word) => have.some((h) => h.startsWith(word)));
        })
        .sort((a, b) => b.date.localeCompare(a.date))
    : [];

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <View className="flex-1 bg-background">
        <FlatList
          data={results}
          keyExtractor={(expense) => expense.id}
          renderItem={({ item, index }) => <ExpenseLine expense={item} showGroup last={index === results.length - 1} />}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <View className="px-margin pb-item">
              <Input value={query} onChangeText={setQuery} placeholder="Search what you spent on" autoFocus autoCorrect={false} returnKeyType="search" className="min-h-[52px] text-[17px]" />
            </View>
          }
          ListEmptyComponent={
            <Text className="px-margin pt-group text-center text-[17px] leading-[22px] text-muted-foreground">
              {words.length ? "No matches" : "Type a word from the description, like dinner or petrol."}
            </Text>
          }
          contentContainerStyle={{ ...readable, paddingTop: 8, paddingBottom: insets.bottom + 32 }}
        />
      </View>
    </KeyboardAvoidingView>
  );
}
