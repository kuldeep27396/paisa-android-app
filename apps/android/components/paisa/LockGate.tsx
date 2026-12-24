import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";

import { Icon } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { askToUnlock, lockSupported, unlockInProgress } from "@/lib/device/lock";
import { useDb } from "@/lib/paisa/store";
import { useThemeColors } from "@/lib/theme";

/** Covers everything until the phone's fingerprint, face or screen lock says it is the owner. */
export function LockGate() {
  const on = useDb().settings.appLock && lockSupported;
  const [locked, setLocked] = useState(on);
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const c = useThemeColors();

  const unlock = useCallback(async () => {
    if (await askToUnlock("Unlock Paisa")) setLocked(false);
  }, []);

  useEffect(() => {
    if (!on) {
      setLocked(false);
      return;
    }
    if (lockedRef.current) unlock();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background" && !unlockInProgress()) setLocked(true);
      if (next === "active" && lockedRef.current && !unlockInProgress()) unlock();
    });
    return () => subscription.remove();
  }, [on, unlock]);

  if (!on || !locked) return null;
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 100 }]} className="items-center justify-center gap-inset bg-background px-margin" accessibilityViewIsModal>
      <Icon name="lock.fill" android="lock" size={44} color={c.primary} />
      <Text accessibilityRole="header" className="text-[22px] font-bold leading-[28px] text-foreground">
        Paisa is locked
      </Text>
      <Button onPress={unlock} className="min-h-[52px] self-stretch">
        Unlock
      </Button>
    </View>
  );
}
