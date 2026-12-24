import { JetBrainsMono_400Regular, JetBrainsMono_500Medium, JetBrainsMono_600SemiBold, JetBrainsMono_700Bold } from "@expo-google-fonts/jetbrains-mono";
import { PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold } from "@expo-google-fonts/plus-jakarta-sans";
import type { TextStyle } from "react-native";

// Plus Jakarta Sans for words, JetBrains Mono for money, UPI IDs, payment references and times.
// Each weight is its own font file, so a weight is chosen by family name and `fontWeight` is reset to normal:
// asking Android for "bold" on top of a bold file smears it.
export const fontFiles = {
  PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold,
  JetBrainsMono_400Regular, JetBrainsMono_500Medium, JetBrainsMono_600SemiBold, JetBrainsMono_700Bold,
};

type Weight = "400" | "500" | "600" | "700";
const SANS: Record<Weight, string> = { "400": "PlusJakartaSans_400Regular", "500": "PlusJakartaSans_500Medium", "600": "PlusJakartaSans_600SemiBold", "700": "PlusJakartaSans_700Bold" };
const MONO: Record<Weight, string> = { "400": "JetBrainsMono_400Regular", "500": "JetBrainsMono_500Medium", "600": "JetBrainsMono_600SemiBold", "700": "JetBrainsMono_700Bold" };

/** The weight a set of Tailwind classes asks for; the last weight class wins, as it does in `cn`. */
export function weightOf(className: string | undefined, fallback: Weight = "400"): Weight {
  const found = className?.match(/(?:^|\s)font-(bold|semibold|medium|normal)(?=\s|$)/g)?.pop()?.trim();
  if (found === "font-bold") return "700";
  if (found === "font-semibold") return "600";
  if (found === "font-medium") return "500";
  if (found === "font-normal") return "400";
  return fallback;
}

/** A whole line that is only an amount, such as "₹1,23,456.50" or "+₹200": these are set in the mono face. */
export function isFigure(text: string): boolean {
  return /^[+\-−]?\s?(?:[₹$€£]|[A-Z]{3}\s)?\s?\d[\d,]*(?:\.\d+)?%?$/.test(text.trim());
}

export function fontStyle(weight: Weight, mono: boolean): TextStyle {
  return mono
    ? { fontFamily: MONO[weight], fontWeight: "normal", fontVariant: ["tabular-nums"] }
    : { fontFamily: SANS[weight], fontWeight: "normal" };
}
