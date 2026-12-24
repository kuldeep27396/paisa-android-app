import { FlatList } from "react-native";

import { Chip } from "./kit";

interface ChipStripProps<T> {
  items: readonly T[];
  idOf: (item: T) => string;
  labelOf: (item: T) => string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

/** One row of choices that runs off the right edge and scrolls sideways, bleeding to the screen's margins. */
export function ChipStrip<T>({ items, idOf, labelOf, selectedId, onSelect }: ChipStripProps<T>) {
  return (
    <FlatList
      horizontal
      data={items}
      keyExtractor={idOf}
      renderItem={({ item }) => <Chip label={labelOf(item)} selected={idOf(item) === selectedId} onPress={() => onSelect(idOf(item))} />}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ marginHorizontal: -20 }}
      contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
    />
  );
}
