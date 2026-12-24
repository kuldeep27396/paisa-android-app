import { Redirect, router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { Chip } from "@/components/paisa/kit";
import { useLanguage } from "@/lib/i18n";
import { completeOnboarding, updateSettings } from "@/lib/paisa/services";
import { act, useDb } from "@/lib/paisa/store";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";

export default function Onboarding() {
  const insets = useSafeAreaInsets();
  const done = useDb().settings.onboardingDone;
  const [name, setName] = useState("");
  const language = useLanguage();
  const ready = name.trim().length >= 1;
  if (done) return <Redirect href="/" />;

  const start = () => {
    if (!ready) return;
    act((db) => completeOnboarding(db, name));
    success();
    router.replace("/");
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView
        className="bg-background"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ ...readable, flexGrow: 1, paddingTop: insets.top + 48, paddingBottom: insets.bottom + 20, paddingHorizontal: 20 }}
      >
        <View className="flex-1 justify-center gap-group">
          <View className="gap-stack">
            <Text className="text-[13px] font-semibold tracking-[3px] text-primary">PAISA</Text>
            <Text className="text-[34px] font-bold leading-[40px] tracking-tight text-foreground">Your money, on your phone.</Text>
            <Text className="text-[17px] leading-[22px] text-muted-foreground">
              Split expenses with friends and see where it goes. It works on this phone straight away, with no account needed to start.
            </Text>
          </View>
          <View className="gap-stack">
            <Text className="text-[13px] font-semibold text-muted-foreground">Language</Text>
            <View className="flex-row flex-wrap gap-stack">
              <Chip label="English" selected={language !== "hi"} onPress={() => act((db) => updateSettings(db, { language: "en" }))} />
              <Chip label="हिन्दी" selected={language === "hi"} onPress={() => act((db) => updateSettings(db, { language: "hi" }))} />
            </View>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">You can change this later in Settings.</Text>
          </View>
          <View className="gap-stack">
            <Text className="text-[13px] font-semibold text-muted-foreground">What should we call you?</Text>
            <Input
              value={name}
              onChangeText={setName}
              placeholder="Your name"
              autoCapitalize="words"
              autoComplete="given-name"
              textContentType="givenName"
              returnKeyType="done"
              onSubmitEditing={start}
              className="min-h-[52px] text-[17px]"
            />
          </View>
        </View>
        <Button onPress={start} disabled={!ready} className={ready ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
          Continue
        </Button>
        <Button variant="ghost" onPress={() => router.push("/backup")} className="mt-2 min-h-[44px]">
          I have a backup
        </Button>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
