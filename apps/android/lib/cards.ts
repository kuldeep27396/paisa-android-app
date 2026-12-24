import { useEffect, useMemo, useState } from "react";

import { rangeOfMonth } from "@/lib/paisa/analytics/ranges";
import { CARD_CATALOG, type CardOffer } from "@/lib/paisa/cards/catalog";
import { mergeCards } from "@/lib/paisa/cards/custom";
import { cardReport, paidByKind, type CardReport } from "@/lib/paisa/cards/rewards";
import * as svc from "@/lib/paisa/services";
import { useDb } from "@/lib/paisa/store";
import { api, USE_MOCK_API } from "@/services/api";

let fetched: CardOffer[] | null = null;

/** The listed cards: the ones built into the app at once, replaced by the server's as soon as it answers. */
export function useListedCards(): readonly CardOffer[] {
  const [offers, setOffers] = useState<readonly CardOffer[]>(fetched ?? CARD_CATALOG);
  useEffect(() => {
    if (USE_MOCK_API || fetched) return;
    let current = true;
    api.listCardOffers().then(
      (list) => {
        if (list.length === 0) return;
        fetched = list;
        if (current) setOffers(list);
      },
      // Without the server the built-in list still answers every question on the screen.
      () => {},
    );
    return () => {
      current = false;
    };
  }, []);
  return offers;
}

/** Every card the screens show: the listed ones with the person's own cards and figures on top. */
export function useCardOffers(): readonly CardOffer[] {
  const listed = useListedCards();
  const own = useDb().settings.ownCards;
  return useMemo(() => mergeCards(listed, own ?? []), [listed, own]);
}

/** What my cards would have given back in a month (`YYYY-MM-01`), from the expenses I paid for. */
export function useCardReport(monthStart: string): CardReport & { chosen: boolean } {
  const db = useDb();
  const offers = useCardOffers();
  const ownedIds = db.settings.cardIds ?? [];
  const active = new Set(svc.activeGroups(db).map((group) => group.id));
  const spend = paidByKind(svc.expenses(db).filter((expense) => active.has(expense.groupId)), svc.categories(db), db.settings.meId ?? "", rangeOfMonth(monthStart));
  return { ...cardReport(spend, offers, ownedIds), chosen: ownedIds.length > 0 };
}
