import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Text } from "@/components/ui/Text";
import { useCardReport } from "@/lib/cards";
import { SPEND_KIND_LABEL } from "@/lib/paisa/cards/catalog";
import { monthName } from "@/lib/paisa/insights";

import { Icon, Kicker, SectionTitle, useMoney, useTone } from "./kit";

/** Says once, under every figure worked out from card rates, how far to trust it. */
export const CARD_NOTE = "Estimates from typical reward rates, before monthly limits and offer conditions. Check your bank's current terms.";

const percent = (value: number) => `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0$/, "")}%`;

/**
 * What the person's cards would have given back on what they paid for in a month, which card to use for what, and
 * the one card they don't have that would add the most. Shown in Insights and under the card list.
 */
export function CardSavings({ month, manage }: { month: string; manage?: boolean }) {
  const report = useCardReport(month);
  const money = useMoney();
  const t = useTone();
  const title = `Credit cards in ${monthName(month)}`;

  if (!report.chosen) {
    if (!manage) return null;
    return (
      <View>
        <SectionTitle>Credit cards</SectionTitle>
        <Pressable accessibilityRole="button" onPress={() => router.push("/cards")} className="mx-margin min-h-[56px] flex-row items-center gap-item rounded-card border border-border bg-card px-inset py-item active:bg-secondary">
          <Icon name="creditcard" android="credit_card" size={22} />
          <View className="flex-1">
            <Text className="text-[15px] font-semibold leading-[20px] text-foreground">Which credit cards do you have?</Text>
            <Text className="text-[13px] leading-[18px] text-muted-foreground">See what they could have given back. No card numbers.</Text>
          </View>
          <Icon name="chevron.right" size={16} />
        </Pressable>
      </View>
    );
  }

  return (
    <View>
      <SectionTitle action={manage ? { label: "Your cards", onPress: () => router.push("/cards") } : undefined}>{title}</SectionTitle>
      {report.spentPaise === 0 ? (
        <Text className="px-margin text-[15px] leading-[20px] text-muted-foreground">Nothing you paid for this month would earn card rewards yet.</Text>
      ) : (
        <View className="gap-item px-margin">
          <View className="gap-inline rounded-card border border-border bg-card px-inset py-item">
            <Kicker>{`Paying ${money(report.spentPaise)} with your cards could have given back`}</Kicker>
            <Text mono className="text-[28px] font-bold leading-[34px]" style={{ color: t.owed }}>
              {money(report.bestPaise)}
            </Text>
            {report.useFor.map((line) => (
              <View key={line.kind} className="flex-row items-center gap-item pt-stack">
                <View className="flex-1">
                  <Text className="text-[15px] leading-[20px] text-foreground">{SPEND_KIND_LABEL[line.kind]}</Text>
                  <Text raw className="text-[13px] leading-[18px] text-muted-foreground">{`${line.card.name} · ${percent(line.percent)}`}</Text>
                </View>
                <Text mono className="text-[15px] font-semibold leading-[20px] text-foreground">{money(line.paise)}</Text>
              </View>
            ))}
          </View>

          {report.owned.length > 1 ? (
            <View className="gap-inline rounded-card border border-border bg-card px-inset py-item">
              <Kicker>If you had used only one card</Kicker>
              {report.owned.map(({ card, paise }) => (
                <View key={card.id} className="flex-row items-center gap-item pt-stack">
                  <Text raw className="flex-1 text-[15px] leading-[20px] text-foreground">{card.name}</Text>
                  <Text mono className="text-[15px] font-semibold leading-[20px] text-foreground">{money(paise)}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {report.suggestion ? (
            <View className="gap-inline rounded-card border border-gold/40 bg-card px-inset py-item">
              <Kicker className="text-gold">A card that would suit your spending</Kicker>
              <Text raw className="text-[17px] font-semibold leading-[22px] text-foreground">{`${report.suggestion.card.name} · ${report.suggestion.card.bank}`}</Text>
              <Text className="text-[15px] leading-[20px] text-foreground">{`About ${money(report.suggestion.extraPaise)} more than your cards this month.`}</Text>
              <Text raw className="text-[13px] leading-[18px] text-muted-foreground">{report.suggestion.card.where}</Text>
            </View>
          ) : null}

          <Text className="text-[13px] leading-[18px] text-muted-foreground">{CARD_NOTE}</Text>
        </View>
      )}
    </View>
  );
}
