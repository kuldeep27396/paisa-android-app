import { useState } from "react";
import { Pressable, type PressableProps, View } from "react-native";

import { pop, useAppColorScheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

import { Text } from "./Text";

const LEDGE = 3;

interface PopButtonProps extends Omit<PressableProps, "style" | "children"> {
  /** primary: the one main action on a screen. quiet: a second action that still deserves weight. danger: cannot be undone. */
  tone?: keyof typeof pop;
  children: string;
  className?: string;
}

/** A crisp-cornered button standing on a hard ledge; pressing it pushes the face down onto the ledge. */
export function PopButton({ tone = "primary", children, className, disabled, onPressIn, onPressOut, ...props }: PopButtonProps) {
  const [down, setDown] = useState(false);
  const look = pop[tone][useAppColorScheme()];
  const sunk = down && !disabled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPressIn={(event) => {
        setDown(true);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setDown(false);
        onPressOut?.(event);
      }}
      className={cn("min-h-[47px]", className)}
      style={{ paddingRight: LEDGE, paddingBottom: LEDGE }}
      {...props}
    >
      <View style={{ position: "absolute", left: LEDGE, top: LEDGE, right: 0, bottom: 0, borderRadius: 8, backgroundColor: look.ledge, opacity: sunk ? 0 : 1 }} />
      <View
        className="flex-1 items-center justify-center rounded-lg px-4 py-[10px]"
        style={{ backgroundColor: look.face, borderWidth: 1, borderColor: look.edge, transform: [{ translateX: sunk ? 2 : 0 }, { translateY: sunk ? 2 : 0 }] }}
      >
        <Text className="text-center text-[16px] font-bold leading-[22px]" style={{ color: look.ink }}>
          {children}
        </Text>
      </View>
    </Pressable>
  );
}
