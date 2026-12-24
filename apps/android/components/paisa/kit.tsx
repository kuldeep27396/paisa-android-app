import { type AndroidSymbol, type SFSymbol, SymbolView } from "expo-symbols";
import type { ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PopButton } from "@/components/ui/PopButton";
import { Text } from "@/components/ui/Text";
import { formatPaise } from "@/lib/paisa/domain/money";
import type { Person } from "@/lib/paisa/domain/types";
import { currencyOf } from "@/lib/paisa/services";
import { useDb } from "@/lib/paisa/store";
import { parseIsoDate } from "@/lib/paisa/utils/date";
import { initials } from "@/lib/paisa/utils/text";
import { symbolProps } from "@/lib/symbols";
import { badge, glass, tone, useAppColorScheme, useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** Amounts in the person's currency: ₹1,23,456.50. */
export function useMoney(): (paise: number) => string {
  const currency = currencyOf(useDb());
  return (paise) => formatPaise(paise, currency);
}

/** Green for money coming to me, red for money I owe, amber for a budget running out. */
export function useTone() {
  return tone[useAppColorScheme()];
}

export function Icon({ name, size = 20, color, android }: { name: SFSymbol; size?: number; color?: string; android?: AndroidSymbol }) {
  const c = useThemeColors();
  return <SymbolView {...symbolProps(name, android ? { android } : {})} size={size} tintColor={color ?? c.foreground} />;
}

/** A person as a quiet initials tile: the same tile for everyone, so color is left to mean money. */
export function Avatar({ person, size = 36 }: { person: Pick<Person, "name">; size?: number }) {
  const look = badge[useAppColorScheme()];
  return (
    <View
      accessibilityLabel={person.name}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: look.fill, borderWidth: 1, borderColor: look.edge }}
      className="items-center justify-center"
    >
      <Text raw style={{ fontSize: size * 0.36, lineHeight: size * 0.5, color: look.ink }} className="font-semibold">
        {initials(person.name)}
      </Text>
    </View>
  );
}

/** The tiny capital label over a section or inside a card. */
export function Kicker({ children, className }: { children: string; className?: string }) {
  return <Text className={cn("text-[10px] font-semibold uppercase leading-[14px] tracking-[0.16em] text-muted-foreground", className)}>{children}</Text>;
}

/** A small status label: SYNCED, PENDING, AI DRAFT. Gold is for anything the AI wrote; amber-free otherwise. */
export function Pill({ label, kind = "quiet" }: { label: string; kind?: "quiet" | "strong" | "gold" | "owed" }) {
  return (
    <View className={cn("rounded-[4px] border px-[6px] py-[2px]", kind === "gold" ? "border-gold/40 bg-gold/10" : kind === "owed" ? "border-owed/40 bg-owed/10" : "border-border-strong bg-elevated")}>
      <Text className={cn("text-[9px] font-semibold uppercase leading-[12px] tracking-[0.14em]", kind === "gold" ? "text-gold" : kind === "owed" ? "text-owed" : kind === "strong" ? "text-foreground" : "text-muted-foreground")}>{label}</Text>
    </View>
  );
}

/** Keeps scrolled rows from showing through the clock and battery icons at the top of a screen without a header. */
export function StatusScrim() {
  const insets = useSafeAreaInsets();
  return <View className="absolute left-0 right-0 top-0 bg-background" style={{ height: insets.top, pointerEvents: "none" }} />;
}

export function SectionTitle({ children, action }: { children: string; action?: { label: string; onPress: () => void } }) {
  return (
    <View className="mb-inline mt-group min-h-[44px] flex-row items-center justify-between px-margin">
      <Text accessibilityRole="header" className="flex-1 text-[10px] font-semibold uppercase leading-[14px] tracking-[0.16em] text-muted-foreground">
        {children}
      </Text>
      {action ? (
        <Pressable accessibilityRole="button" onPress={action.onPress} className="min-h-[44px] justify-center pl-inset active:opacity-60">
          <Text className="text-[13px] font-semibold text-foreground">{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

interface ListRowProps {
  leading?: ReactNode;
  title: string;
  detail?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  last?: boolean;
  accessibilityLabel?: string;
}

/** A plain list line on the ground, with a hairline that starts at the text. */
export function ListRow({ leading, title, detail, trailing, onPress, chevron, last, accessibilityLabel }: ListRowProps) {
  const c = useThemeColors();
  const body = (
    <View className="min-h-[56px] flex-row items-center gap-item px-margin">
      {leading ? <View className="w-[36px] items-center">{leading}</View> : null}
      <View className={cn("min-h-[56px] flex-1 flex-row items-center gap-item py-stack", !last && "border-b-hairline border-border")}>
        <View className="flex-1">
          <Text className="text-[17px] leading-[22px] text-foreground">{title}</Text>
          {detail ? <Text className="text-[13px] leading-[18px] text-muted-foreground">{detail}</Text> : null}
        </View>
        {trailing}
        {chevron ? <Icon name="chevron.right" size={16} color={c.meta} /> : null}
      </View>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} className="active:bg-secondary">
      {body}
    </Pressable>
  );
}

export function Chip({ label, selected, onPress, leading }: { label: string; selected?: boolean; onPress: () => void; leading?: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      className={cn(
        "min-h-[44px] flex-row items-center gap-stack rounded-lg border px-4",
        selected ? "border-primary bg-primary active:bg-primary/90" : "border-border bg-card active:bg-secondary",
      )}
    >
      {leading}
      <Text className={cn("text-[15px]", selected ? "font-semibold text-primary-foreground" : "text-foreground")}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, error, children }: { label: string; error?: string | null; children: ReactNode }) {
  return (
    <View className="gap-stack">
      <Text className="text-[10px] font-semibold uppercase leading-[14px] tracking-[0.16em] text-muted-foreground">{label}</Text>
      {children}
      {error ? <Text className="text-[13px] text-destructive">{error}</Text> : null}
    </View>
  );
}

/** A short task that rises from the bottom at the height of what it holds. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const smoke = glass[useAppColorScheme()];
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={[{ flex: 1, backgroundColor: smoke.scrim }, Platform.OS === "web" ? ({ backdropFilter: "blur(24px)" } as object) : null]} />
        <View className="rounded-t-hero border-x border-t border-border-strong bg-elevated" style={{ maxHeight: "86%", paddingBottom: insets.bottom + 16 }}>
          <View className="flex-row items-center justify-between pl-margin pr-stack pt-stack">
            <Text accessibilityRole="header" className="flex-1 text-[22px] font-bold leading-[28px] text-foreground">
              {title}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60">
              <Icon name="xmark" size={20} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, gap: 16 }}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** 2027-01-31 → "31 Jan 2027". */
export function shortDate(iso: string): string {
  const when = parseIsoDate(iso);
  const month = MONTH_SHORT[when.getMonth()] ?? "";
  return `${when.getDate()} ${month.charAt(0)}${month.slice(1).toLowerCase()} ${when.getFullYear()}`;
}

const MONTH_SHORT = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;

interface LedgerRowProps {
  /** YYYY-MM-DD: drawn in the margin as the day over the month, as in a ledger. */
  date: string;
  title: string;
  detail?: string;
  amount: string;
  /** A second figure under the amount: my share, or what it did to my balance. */
  sub?: string;
  subTone?: "owed" | "owe" | "quiet";
  onPress?: () => void;
  last?: boolean;
  /** Small labels under the detail line. */
  badges?: ReactNode;
}

/** The ledger line: date margin, what it was, and the money column on the right. The same everywhere. */
export function LedgerRow({ date, title, detail, amount, sub, subTone = "quiet", onPress, last, badges }: LedgerRowProps) {
  const t = useTone();
  const c = useThemeColors();
  const when = parseIsoDate(date);
  const subColor = subTone === "owed" ? t.owed : subTone === "owe" ? t.owe : c.mutedForeground;
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={`${title}, ${amount}${sub ? `, ${sub}` : ""}, ${when.toDateString()}`}
      onPress={onPress}
      disabled={!onPress}
      className="flex-row items-stretch pl-margin active:bg-secondary"
    >
      <View className="w-[44px] items-center justify-center border-r-hairline border-border py-item pr-item">
        <Text className="text-[17px] font-semibold leading-[22px] text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
          {when.getDate()}
        </Text>
        <Text mono className="text-[10px] font-medium leading-[14px] tracking-[0.08em] text-muted-foreground">{MONTH_SHORT[when.getMonth()]}</Text>
      </View>
      <View className={cn("min-h-[60px] flex-1 flex-row items-center gap-item py-item pl-item pr-margin", !last && "border-b-hairline border-border")}>
        <View className="flex-1">
          <Text raw className="text-[17px] leading-[22px] text-foreground">{title}</Text>
          {detail ? <Text className="text-[13px] leading-[18px] text-muted-foreground">{detail}</Text> : null}
          {badges}
        </View>
        <View className="items-end">
          <Text className="text-[17px] font-semibold leading-[22px] text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {amount}
          </Text>
          {sub ? (
            <Text className="text-[13px] leading-[18px]" style={{ color: subColor, fontVariant: ["tabular-nums"] }}>
              {sub}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

/** A yes/no before something that cannot be undone. */
export function ConfirmSheet({
  open, title, message, confirmLabel, onConfirm, onClose,
}: { open: boolean; title: string; message: string; confirmLabel: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <Text className="text-[17px] leading-[22px] text-foreground">{message}</Text>
      <PopButton
        tone="danger"
        className="min-h-[52px]"
        onPress={() => {
          onClose();
          onConfirm();
        }}
      >
        {confirmLabel}
      </PopButton>
      <Pressable accessibilityRole="button" onPress={onClose} className="min-h-[44px] items-center justify-center rounded-control active:bg-secondary">
        <Text className="font-semibold text-foreground">Cancel</Text>
      </Pressable>
    </Sheet>
  );
}
