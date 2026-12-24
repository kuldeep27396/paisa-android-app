import type { Ref } from "react";
import { TextInput, type TextInputInstance, type TextInputProps } from "react-native";

import { useT } from "@/lib/i18n";
import { fontStyle, weightOf } from "@/lib/fonts";
import { cn } from "@/lib/utils";

interface InputProps extends TextInputProps {
  className?: string;
  ref?: Ref<TextInputInstance>;
}

export function Input({ className, ref, placeholder, style, ...props }: InputProps) {
  const t = useT();
  return (
    <TextInput
      ref={ref}
      placeholder={placeholder ? t(placeholder) : undefined}
      className={cn(
        "min-h-[44px] rounded-lg border border-border bg-input px-4 py-3 text-base text-foreground placeholder:text-muted-foreground",
        className,
      )}
      style={[fontStyle(weightOf(className), false), style]}
      {...props}
    />
  );
}
