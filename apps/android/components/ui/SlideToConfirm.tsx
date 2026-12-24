import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, PanResponder, View } from "react-native";

import { Icon } from "@/components/paisa/kit";
import { success, tick } from "@/lib/haptics";
import { slide } from "@/lib/theme";

import { Text } from "./Text";

const HEIGHT = 60;
const PAD = 4;
const HANDLE = HEIGHT - PAD * 2;

interface SlideToConfirmProps {
  /** Written on the track, such as "Slide to mark paid". */
  label: string;
  onConfirm: () => void;
  disabled?: boolean;
}

/**
 * A deliberate confirmation for the two actions that move money in the book: the handle has to be dragged to the far
 * end, so a stray tap can't do it. Screen readers get it as a button they can activate.
 */
export function SlideToConfirm({ label, onConfirm, disabled }: SlideToConfirmProps) {
  const x = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const [done, setDone] = useState(false);
  const travel = Math.max(0, width - HANDLE - PAD * 2);
  const live = useRef({ travel, disabled, onConfirm, alive: true });
  live.current.travel = travel;
  live.current.disabled = disabled;
  live.current.onConfirm = onConfirm;

  useEffect(() => {
    const state = live.current;
    state.alive = true;
    return () => {
      state.alive = false;
    };
  }, []);

  const settle = (to: number, then?: () => void) =>
    Animated.timing(x, { toValue: to, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(then);

  const confirm = () => {
    setDone(true);
    success();
    live.current.onConfirm();
    // The form may refuse (a missing amount, say) and stay on screen: hand the handle back.
    setTimeout(() => {
      if (!live.current.alive) return;
      setDone(false);
      settle(0);
    }, 900);
  };
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !live.current.disabled,
        onMoveShouldSetPanResponder: (_, g) => !live.current.disabled && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => tick(),
        onPanResponderMove: (_, g) => x.setValue(Math.min(live.current.travel, Math.max(0, g.dx))),
        onPanResponderRelease: (_, g) => {
          const reach = live.current.travel;
          if (reach > 0 && g.dx >= reach * 0.86) settle(reach, () => confirmRef.current());
          else settle(0);
        },
        onPanResponderTerminate: () => settle(0),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const fade = x.interpolate({ inputRange: [0, Math.max(1, travel * 0.6)], outputRange: [1, 0], extrapolate: "clamp" });
  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Slide the handle to the right to confirm"
      accessibilityState={{ disabled: !!disabled }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "activate" && !disabled) confirm();
      }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{ height: HEIGHT, borderRadius: HEIGHT / 2, backgroundColor: slide.track, borderWidth: 1, borderColor: slide.edge, justifyContent: "center", opacity: disabled ? 0.4 : 1 }}
    >
      <Animated.View style={{ position: "absolute", left: HANDLE + PAD, right: PAD * 3, opacity: fade, alignItems: "center" }}>
        <Text className="text-center text-[11px] font-semibold uppercase leading-[16px] tracking-[0.16em]" style={{ color: slide.label }}>
          {label}
        </Text>
      </Animated.View>
      <Animated.View
        {...pan.panHandlers}
        testID="slide-handle"
        style={{ position: "absolute", left: PAD, width: HANDLE, height: HANDLE, borderRadius: HANDLE / 2, backgroundColor: done ? slide.done : slide.handle, alignItems: "center", justifyContent: "center", transform: [{ translateX: x }] }}
      >
        <Icon name={done ? "checkmark" : "arrow.right"} size={22} color={slide.ink} />
      </Animated.View>
    </View>
  );
}
