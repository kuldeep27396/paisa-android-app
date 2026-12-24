import type { AndroidSymbol, SFSymbol } from "expo-symbols";

import type { TabAction } from "@/components/tab-action-shared";

export interface AppTab {
  name: string;
  title: string;
  sf: { default: SFSymbol; selected: SFSymbol };
  md: AndroidSymbol;
  web: AndroidSymbol;
}

// The one list both tab layouts draw from. "Home" is the book: where the money stands and what was last written.
export const tabs: AppTab[] = [
  { name: "index", title: "Home", sf: { default: "book", selected: "book.fill" }, md: "menu_book", web: "menu_book" },
  { name: "groups", title: "Groups", sf: { default: "person.3", selected: "person.3.fill" }, md: "groups", web: "groups" },
  { name: "friends", title: "Friends", sf: { default: "person.2", selected: "person.2.fill" }, md: "group", web: "group" },
  { name: "settings", title: "Settings", sf: { default: "gearshape", selected: "gearshape.fill" }, md: "settings", web: "settings" },
];

export const tabAction: TabAction = { title: "Add expense", sf: "plus", md: "add", web: "add", href: "/add" };

// Kept for the tab-bar helpers; the dock itself is drawn in black, white and one gold ring.
export const accent = "#0a0a0c";
export const accentTint = "#e9e9e5";
