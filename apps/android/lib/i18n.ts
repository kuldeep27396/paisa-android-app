import { useSyncExternalStore } from "react";

import type { Language } from "@/lib/paisa/db";
import { HI } from "@/lib/paisa/i18n/hi";
import { makeTranslator } from "@/lib/paisa/i18n/translate";
import { getDb, subscribeDb } from "@/lib/paisa/store";

const hindi = makeTranslator(HI);

export const getLanguage = (): Language => getDb().settings.language ?? "en";

/** The language chosen in Settings. Screens re-draw when it changes. */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribeDb, getLanguage, getLanguage);
}

/** The app's wording is written in English; this gives the line in `language`, or the English when there is no translation. */
export function translate(language: Language, text: string): string {
  return language === "hi" ? hindi(text) : text;
}

/** For wording that does not go through `Text`: screen titles, placeholders, menu items. */
export function useT(): (text: string) => string {
  const language = useLanguage();
  return (text) => translate(language, text);
}
