import type { AndroidSymbol, SFSymbol } from "expo-symbols";
import { useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Toggle } from "@/components/native";
import { ChipStrip } from "@/components/paisa/ChipStrip";
import { Field, Icon, ListRow, Sheet } from "@/components/paisa/kit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { readable } from "@/lib/layout";
import type { Account, AccountType } from "@/lib/paisa/domain/types";
import * as svc from "@/lib/paisa/services";
import { act, useDb } from "@/lib/paisa/store";
import { useThemeColors } from "@/lib/theme";

const TYPES: { id: AccountType; label: string; icon: SFSymbol; android?: AndroidSymbol }[] = [
  { id: "cash", label: "Cash", icon: "banknote" },
  { id: "bank", label: "Bank", icon: "building.columns" },
  { id: "card", label: "Card", icon: "creditcard" },
  { id: "upi", label: "UPI", icon: "iphone" },
  { id: "wallet", label: "Wallet", icon: "wallet.bifold", android: "account_balance_wallet" },
];

export default function Accounts() {
  const db = useDb();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const c = useThemeColors();
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("card");
  const [last4, setLast4] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = svc.accounts(db);
  const current = editing && editing !== "new" ? editing : null;
  const inUse = current ? svc.accountUseCount(db, current.id) : 0;
  const fallback = list.find((a) => a.isDefault && a.id !== current?.id) ?? list.find((a) => a.id !== current?.id);

  const open = (target: Account | "new") => {
    setEditing(target);
    setName(target === "new" ? "" : target.name);
    setType(target === "new" ? "card" : target.type);
    setLast4(target === "new" ? "" : target.last4 ?? "");
    setIsDefault(target === "new" ? false : target.isDefault);
    setError(null);
  };
  const save = () => {
    try {
      const input = { name, type, last4: last4 || null, isDefault };
      act((d) => (current ? svc.updateAccount(d, current.id, input) : svc.addAccount(d, input)));
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be saved");
    }
  };
  const remove = () => {
    if (!current) return;
    try {
      act((d) => svc.deleteAccount(d, current.id, { reassign: true }));
      setEditing(null);
      toast.show({ message: inUse ? `${current.name} deleted, ${inUse} expenses moved to ${fallback?.name ?? "your default"}` : `${current.name} deleted` });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That could not be deleted");
    }
  };

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={list}
        keyExtractor={(account) => account.id}
        renderItem={({ item, index }) => (
          <ListRow
            leading={<Icon name={TYPES.find((t) => t.id === item.type)?.icon ?? "banknote"} android={TYPES.find((t) => t.id === item.type)?.android} size={24} color={c.primary} />}
            title={item.name}
            detail={item.last4 ? `Ending ${item.last4}` : TYPES.find((t) => t.id === item.type)?.label}
            trailing={item.isDefault ? <Text className="text-[13px] font-semibold text-primary">Default</Text> : undefined}
            chevron
            last={index === list.length - 1}
            onPress={() => open(item)}
          />
        )}
        ListFooterComponent={
          <View className="px-margin pt-group">
            <Button variant="tinted" className="min-h-[52px]" onPress={() => open("new")}>
              Add a way to pay
            </Button>
          </View>
        }
        contentContainerStyle={{ ...readable, paddingTop: 8, paddingBottom: insets.bottom + 32 }}
      />
      <Sheet open={!!editing} onClose={() => setEditing(null)} title={current ? "Edit" : "New way to pay"}>
        <Field label="Name" error={error}>
          <Input value={name} onChangeText={setName} placeholder="HDFC Card, Paytm, Cash" autoCapitalize="words" autoFocus={!current} className="min-h-[52px] text-[17px]" />
        </Field>
        <Field label="Type">
          <ChipStrip items={TYPES} idOf={(t) => t.id} labelOf={(t) => t.label} selectedId={type} onSelect={(id) => setType(id as AccountType)} />
        </Field>
        <Field label="Last 4 digits">
          <Input value={last4} onChangeText={(next) => setLast4(next.replace(/\D/g, "").slice(0, 4))} placeholder="Optional" keyboardType="number-pad" inputMode="numeric" maxLength={4} className="min-h-[52px] text-[17px]" />
        </Field>
        <Toggle label="Use by default" detail="Filled in when you add an expense" value={isDefault} onChange={setIsDefault} disabled={!!current?.isDefault} />
        <Button onPress={save} disabled={!name.trim()} className={name.trim() ? "min-h-[52px]" : "min-h-[52px] opacity-40"}>
          Save
        </Button>
        {current && list.length > 1 ? (
          <Button variant="ghost" onPress={remove}>
            {inUse ? `Delete and move ${inUse} expenses to ${fallback?.name ?? "default"}` : "Delete"}
          </Button>
        ) : null}
      </Sheet>
    </View>
  );
}
