import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useOnline } from "@/lib/device/online";
import { useTone } from "@/components/paisa/kit";
import { shimmer, useAppColorScheme } from "@/lib/theme";
import { messageOf, USE_MOCK_API } from "@/services/api";

import { Icon } from "./kit";

// The shared states of every screen that asks the server for something: waiting, failed, offline, and "this is stand-in data".

/** One loading block; it breathes between two close greys rather than flashing. */
function Bone({ pulse, className }: { pulse: Animated.AnimatedInterpolation<string>; className: string }) {
  return <Animated.View className={className} style={{ backgroundColor: pulse }} />;
}

/** Rows in the shape of a list that is on its way. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  const [from, to] = shimmer[useAppColorScheme()];
  const beat = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(beat, { toValue: 1, duration: 700, useNativeDriver: false }),
        Animated.timing(beat, { toValue: 0, duration: 700, useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [beat]);
  const pulse = beat.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  return (
    <View accessibilityLabel="Loading" className="gap-item px-margin py-item">
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} className="flex-row items-center gap-item">
          <Bone pulse={pulse} className="h-[36px] w-[36px] rounded-[10px]" />
          <View className="flex-1 gap-stack">
            <Bone pulse={pulse} className="h-[14px] w-2/3 rounded-[4px]" />
            <Bone pulse={pulse} className="h-[10px] w-1/3 rounded-[4px]" />
          </View>
        </View>
      ))}
    </View>
  );
}

/** What failed, in plain words, with a way to try again. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View className="items-center gap-item px-margin py-group">
      <Text className="text-center text-[17px] leading-[22px] text-foreground">{message}</Text>
      <Button variant="tinted" className="min-h-[44px]" onPress={onRetry}>
        Try again
      </Button>
    </View>
  );
}

/** Shown at the top of screens that need the internet, only while there is none. */
export function OfflineBanner() {
  const online = useOnline();
  const t = useTone();
  if (online) return null;
  return (
    <View accessibilityRole="alert" className="mx-margin mt-stack flex-row items-center gap-item rounded-lg border border-border bg-card px-inset py-item">
      <Icon name="wifi.slash" android="wifi_off" size={20} color={t.near} />
      <Text className="flex-1 text-[15px] leading-[20px] text-foreground">You're offline. What you add is kept on this phone and sent when the connection is back.</Text>
    </View>
  );
}

/** Says once, where it matters, that no server is connected yet. Hidden as soon as one is. */
export function DemoNote({ children }: { children?: string }) {
  if (!USE_MOCK_API) return null;
  return (
    <View className="flex-row items-start gap-item rounded-lg border border-border bg-card px-inset py-item">
      <Icon name="info.circle" android="info" size={20} />
      <Text className="flex-1 text-[13px] leading-[18px] text-muted-foreground">
        {children ?? "Demo mode: no server is connected yet, so this runs on stand-in data kept on this phone."}
      </Text>
    </View>
  );
}

export type Load<T> = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; data: T };

/** Runs a request when the screen opens (and whenever `key` changes), and again on `retry`. */
export function useLoad<T>(run: () => Promise<T>, key: string): { load: Load<T>; retry: () => void; set: (data: T) => void } {
  const [load, setLoad] = useState<Load<T>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const runner = useRef(run);
  runner.current = run;
  useEffect(() => {
    let current = true;
    setLoad({ state: "loading" });
    runner.current().then(
      (data) => current && setLoad({ state: "ready", data }),
      (error) => current && setLoad({ state: "error", message: messageOf(error) }),
    );
    return () => {
      current = false;
    };
  }, [key, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const set = useCallback((data: T) => setLoad({ state: "ready", data }), []);
  return { load, retry, set };
}
