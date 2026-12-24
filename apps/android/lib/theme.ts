import { DarkTheme, DefaultTheme, type Theme } from "expo-router";
import { colorScheme, useColorScheme } from "nativewind";
import { type ColorValue, DynamicColorIOS, Platform, StyleSheet } from "react-native";

export { innerRadius, radius } from "./radius";

// Spacing steps in pt; the same names as the Tailwind spacing tokens.
export const space = { inline: 4, stack: 8, item: 12, inset: 16, margin: 20, group: 32, pause: 48, hero: 96 } as const;

// One device pixel: the width of every separator line (`border-hairline`, `h-hairline` in classes).
export const hairline = StyleSheet.hairlineWidth;

// Paisa's idea: a dark, quiet ledger. Near-black canvas, opaque cards with a thin edge, white as the one loud color;
// the light appearance turns the same idea over (paper canvas, white cards, black as the loud color).
// Green, red and gold are kept for meaning: owed to me, I owe, and anything the AI drafted.
// Hex mirror of the RGB channels in global.css — change a token in both places.
export const palette = {
  light: {
    background: "#f4f4f1",
    foreground: "#0a0a0c",
    card: "#ffffff",
    cardForeground: "#0a0a0c",
    elevated: "#ffffff",
    primary: "#0a0a0c",
    primaryForeground: "#ffffff",
    secondary: "#e9e9e5",
    secondaryForeground: "#0a0a0c",
    muted: "#e9e9e5",
    mutedForeground: "#5a5a64",
    meta: "#6e6e78",
    destructive: "#c82828",
    destructiveForeground: "#ffffff",
    border: "#deded9",
    borderStrong: "#c4c4be",
    input: "#ffffff",
    gold: "#8a6818",
  },
  dark: {
    background: "#0a0a0c",
    foreground: "#ffffff",
    card: "#141417",
    cardForeground: "#ffffff",
    elevated: "#1c1c21",
    primary: "#ffffff",
    primaryForeground: "#0a0a0c",
    secondary: "#1c1c21",
    secondaryForeground: "#ffffff",
    muted: "#1c1c21",
    mutedForeground: "#8e8e98",
    meta: "#5a5a64",
    destructive: "#ff5c5c",
    destructiveForeground: "#0a0a0c",
    border: "#242428",
    borderStrong: "#3a3a40",
    input: "#141417",
    gold: "#e5c07b",
  },
} as const;

export type ColorScheme = keyof typeof palette;
export type ThemeColors = (typeof palette)[ColorScheme];

// NativeWind's store is what `dark:` utilities read, so hook colors and utilities cannot disagree.
export function useAppColorScheme(): ColorScheme {
  return useColorScheme().colorScheme === "dark" ? "dark" : "light";
}

export function useThemeColors(): ThemeColors {
  return palette[useAppColorScheme()];
}

/**
 * A color with a light and a dark value, for style props on every platform (`DynamicColorIOS` throws on Android).
 *
 * iOS swaps it natively when the appearance changes. Android and web return the value for the scheme at the time
 * of the call, so call it while rendering a component that re-renders on a scheme change (one using `useThemeColors`).
 */
export function dynamicColor(light: string, dark: string): ColorValue {
  if (Platform.OS === "ios") return DynamicColorIOS({ light, dark });
  return colorScheme.get() === "dark" ? dark : light;
}

function navigationTheme(scheme: ColorScheme, base: Theme): Theme {
  const colors = palette[scheme];
  return {
    ...base,
    colors: {
      primary: colors.primary,
      background: colors.background,
      card: colors.card,
      text: colors.foreground,
      border: colors.border,
      notification: colors.destructive,
    },
  };
}

export const navigationThemes: Record<ColorScheme, Theme> = {
  light: navigationTheme("light", DefaultTheme),
  dark: navigationTheme("dark", DarkTheme),
};

// The deep ink band the first screen opens on, and what is written on it. Fixed in both appearances.
export const band = { light: "#0a0a0c", dark: "#141417", ink: "#ffffff", quiet: "#8e8e98" } as const;

// Money owed to me and money I owe, readable on the ground in each appearance.
export const tone = {
  light: { owed: "#00805e", owe: "#c82828", near: "#8a6818" },
  dark: { owed: "#00d09c", owe: "#ff5c5c", near: "#e5c07b" },
} as const;

// Category hues for charts: one lightness and chroma, so no slice shouts.
export const chartHues = ["#3d6fd6", "#c2662e", "#2f9a78", "#a855b8", "#b8962e", "#d0557a", "#7a8499"] as const;

// A QR code is always dark on white, in both appearances: scanners read an inverted code poorly.
export const qrInk = { ink: "#000000", paper: "#ffffff" } as const;

// Google's sign-in button has fixed colors in each appearance, set by Google's branding rules, not by the app's palette.
export const googleButton = {
  light: { background: "#FFFFFF", border: "#747775", text: "#1F1F1F" },
  dark: { background: "#131314", border: "#8E918F", text: "#E3E3E3" },
} as const;

// Smoked glass: only the floating dock, a sticky header and the scrim behind a sheet.
export const glass = {
  light: { fill: "rgba(255,255,255,0.82)", edge: "rgba(10,10,12,0.10)", scrim: "rgba(10,10,12,0.45)" },
  dark: { fill: "rgba(18,18,22,0.80)", edge: "rgba(255,255,255,0.10)", scrim: "rgba(5,5,7,0.72)" },
} as const;

// The pressable button: a flat face over a hard ledge it sinks into. `ledge` is the 3px step to the right and below.
export const pop = {
  primary: {
    light: { face: "#0a0a0c", ink: "#ffffff", ledge: "#8e8e98", edge: "#0a0a0c" },
    dark: { face: "#ffffff", ink: "#0a0a0c", ledge: "#3a3a44", edge: "#ffffff" },
  },
  quiet: {
    light: { face: "#ffffff", ink: "#0a0a0c", ledge: "#0a0a0c", edge: "#0a0a0c" },
    dark: { face: "#1c1c21", ink: "#ffffff", ledge: "#000000", edge: "#3a3a40" },
  },
  danger: {
    light: { face: "#c82828", ink: "#ffffff", ledge: "#6e1414", edge: "#c82828" },
    dark: { face: "#ff5c5c", ink: "#0a0a0c", ledge: "#7a2222", edge: "#ff5c5c" },
  },
} as const;

// The slide-to-confirm track is dark with a white handle in both appearances, so it always reads as the same control.
export const slide = { track: "#141417", edge: "#3a3a40", handle: "#ffffff", ink: "#0a0a0c", label: "#8e8e98", done: "#00d09c" } as const;

// Initials badge for a person: one quiet tile, never a color per person.
export const badge = {
  light: { fill: "#e9e9e5", edge: "#c4c4be", ink: "#0a0a0c" },
  dark: { fill: "#222228", edge: "#3a3a40", ink: "#ffffff" },
} as const;

// A loading block breathes between these two.
export const shimmer = { light: ["#e9e9e5", "#dcdcd6"], dark: ["#1c1c21", "#26262d"] } as const;
