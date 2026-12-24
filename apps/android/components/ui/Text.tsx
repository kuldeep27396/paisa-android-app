import { StyleSheet, Text as RNText, type TextProps as RNTextProps } from "react-native";

import { fontStyle, isFigure, weightOf } from "@/lib/fonts";

import { translate, useLanguage } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface TextProps extends RNTextProps {
  variant?: "default" | "title" | "subtitle" | "caption";
  /** Shown exactly as given, in every language: names, descriptions and anything else the person typed. */
  raw?: boolean;
  /** Set in the mono face with fixed-width digits: money, UPI IDs, payment references and times. A line that is only an amount gets it by itself. */
  mono?: boolean;
}

const variantWeight = { default: "400", title: "700", subtitle: "600", caption: "400" } as const;

const variantStyles = {
  default: "text-base text-foreground",
  title: "text-2xl font-bold text-foreground",
  subtitle: "text-lg font-semibold text-foreground",
  caption: "text-sm text-muted-foreground",
};

/** The app's wording is written in English; in another language a line is swapped for its translation when there is one. */
export function Text({ variant = "default", className, raw, mono, style, children, ...props }: TextProps) {
  const language = useLanguage();
  let shown = children;
  if (!raw && language !== "en") {
    if (typeof children === "string") shown = translate(language, children);
    else if (Array.isArray(children) && children.every((part) => typeof part === "string" || typeof part === "number")) {
      const whole = children.join("");
      const translated = translate(language, whole);
      if (translated !== whole) shown = translated;
    }
  }
  const figure =
    mono ??
    ((typeof shown === "string" && isFigure(shown)) || !!StyleSheet.flatten(style)?.fontVariant?.includes("tabular-nums"));
  return (
    <RNText className={cn(variantStyles[variant], className)} style={[fontStyle(weightOf(className, variantWeight[variant]), figure), style]} {...props}>
      {shown}
    </RNText>
  );
}
