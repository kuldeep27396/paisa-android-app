import { Pressable, type PressableProps } from "react-native";

import { cn } from "@/lib/utils";

import { PopButton } from "./PopButton";
import { Text } from "./Text";

interface ButtonProps extends PressableProps {
  // Use tinted for secondary actions, not outline.
  variant?: "default" | "tinted" | "ghost";
  children: string;
}

const baseStyles = "min-h-[44px] items-center justify-center rounded-lg px-4 py-3";

// Tinted pressed state stops at 18% in dark mode: the label falls under 4.5:1 on a card beyond that.
const variantStyles = {
  default: "bg-primary active:bg-primary/90",
  tinted: "border border-border-strong bg-elevated active:bg-secondary",
  ghost: "active:bg-secondary",
};

const textVariantStyles = {
  default: "font-semibold text-primary-foreground",
  tinted: "font-semibold text-foreground",
  ghost: "font-semibold text-foreground",
};

export function Button({ variant = "default", children, className, ...props }: ButtonProps) {
  // The main action is the tactile button everywhere; the two quieter kinds stay flat so a screen has one thing to press.
  if (variant === "default") {
    return (
      <PopButton className={className} {...props}>
        {children}
      </PopButton>
    );
  }
  return (
    <Pressable accessibilityRole="button" className={cn(baseStyles, variantStyles[variant], className)} {...props}>
      <Text className={textVariantStyles[variant]}>{children}</Text>
    </Pressable>
  );
}
