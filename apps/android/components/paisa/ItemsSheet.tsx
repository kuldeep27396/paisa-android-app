import { useState } from "react";
import { Pressable, View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { tick } from "@/lib/haptics";
import { ItemsError, splitByItems, type ItemsResult } from "@/lib/paisa/domain/items";
import { paiseToInputValue, parseToPaise } from "@/lib/paisa/domain/money";
import type { BillItem, Person } from "@/lib/paisa/domain/types";
import { uuid } from "@/lib/paisa/utils/ids";
import { useThemeColors } from "@/lib/theme";

import { Chip, Icon, Sheet, useMoney } from "./kit";

type Line = { id: string; name: string; price: string; personIds: string[] };

interface Props {
  open: boolean;
  onClose: () => void;
  members: Person[];
  /** The lines saved with the expense, and what its total was, so tax and tip can be shown again. */
  initial: BillItem[] | null;
  initialTotalPaise: number;
  onApply: (items: BillItem[], result: ItemsResult) => void;
}

const paiseOf = (text: string): number => {
  try {
    return text.trim() ? parseToPaise(text) : 0;
  } catch {
    return 0;
  }
};

/** Enter a bill line by line and tap who had each. Tax and tip are spread by what each person's lines came to. */
export function ItemsSheet({ open, onClose, members, initial, initialTotalPaise, onApply }: Props) {
  const money = useMoney();
  const c = useThemeColors();
  const everyone = members.map((m) => m.id);
  const blank = (): Line => ({ id: uuid(), name: "", price: "", personIds: everyone });
  const [lines, setLines] = useState<Line[]>([]);
  const [extra, setExtra] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const sum = initial?.reduce((total, item) => total + item.amountPaise, 0) ?? 0;
      setLines(initial?.length ? initial.map((item) => ({ id: item.id, name: item.name, price: paiseToInputValue(item.amountPaise), personIds: item.personIds.filter((id) => everyone.includes(id)) })) : [blank()]);
      setExtra(initial?.length && initialTotalPaise > sum ? paiseToInputValue(initialTotalPaise - sum) : "");
      setError(null);
    }
  }

  const change = (id: string, patch: Partial<Line>) => setLines((prev) => prev.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  const filled = lines.filter((line) => line.name.trim() || line.price.trim());
  const items: BillItem[] = filled.map((line, index) => ({ id: line.id, name: line.name.trim() || `Item ${index + 1}`, amountPaise: paiseOf(line.price), personIds: line.personIds }));
  const total = items.reduce((sum, item) => sum + item.amountPaise, 0) + paiseOf(extra);

  const apply = () => {
    try {
      onApply(items, splitByItems(items, paiseOf(extra)));
      onClose();
    } catch (e) {
      setError(e instanceof ItemsError ? e.message : "That bill could not be split");
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Split by items">
      {lines.map((line, index) => (
        <View key={line.id} className="gap-stack border-b-hairline border-border pb-inset">
          <View className="flex-row items-center gap-stack">
            <Input value={line.name} onChangeText={(name) => change(line.id, { name })} placeholder="Item" accessibilityLabel={`Item ${index + 1} name`} autoCapitalize="sentences" className="min-h-[52px] min-w-0 flex-1 text-[17px]" />
            <Input value={line.price} onChangeText={(price) => change(line.id, { price })} placeholder="0.00" keyboardType="decimal-pad" inputMode="decimal" accessibilityLabel={`Item ${index + 1} price`} className="min-h-[52px] w-[104px] text-right text-[17px]" />
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove item ${index + 1}`} onPress={() => setLines((prev) => prev.filter((l) => l.id !== line.id))} className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60">
              <Icon name="minus.circle" size={22} color={c.mutedForeground} />
            </Pressable>
          </View>
          <View className="flex-row flex-wrap gap-stack">
            {members.map((member) => {
              const on = line.personIds.includes(member.id);
              return (
                <Chip
                  key={member.id}
                  label={member.isMe ? "You" : member.name}
                  selected={on}
                  onPress={() => {
                    tick();
                    change(line.id, { personIds: on ? line.personIds.filter((id) => id !== member.id) : [...line.personIds, member.id] });
                  }}
                />
              );
            })}
          </View>
        </View>
      ))}
      <Button variant="tinted" className="min-h-[52px]" onPress={() => setLines((prev) => [...prev, blank()])}>
        Add another item
      </Button>
      <View className="flex-row items-center gap-item">
        <Text className="flex-1 text-[17px] leading-[22px] text-foreground">Tax and tip</Text>
        <Input value={extra} onChangeText={setExtra} placeholder="0.00" keyboardType="decimal-pad" inputMode="decimal" accessibilityLabel="Tax and tip" className="min-h-[52px] w-[104px] text-right text-[17px]" />
      </View>
      <Text className="text-[13px] leading-[18px] text-muted-foreground">Tax and tip are shared in proportion to what each person had.</Text>
      {error ? <Text className="text-[13px] leading-[18px] text-destructive">{error}</Text> : null}
      <Button className="min-h-[52px]" onPress={apply}>
        {`Use this split · ${money(total)}`}
      </Button>
    </Sheet>
  );
}
