import { router } from "expo-router";

import { draftToForm, type AiDraft } from "@/lib/paisa/social";
import { getDb } from "@/lib/paisa/store";

/** Opens the expense form on a draft, for the person to check. This never saves anything. */
export function reviewDraft(draft: AiDraft, receipt: string | null = null): void {
  const form = draftToForm(getDb(), draft);
  router.replace({
    pathname: "/expense/edit",
    params: {
      review: draft.source, groupId: form.groupId, amount: form.amount, description: form.description, payer: form.payer, date: form.date,
      splitType: form.splitType, included: form.included.join(","), sample: draft.sample ? "1" : "", draftCurrency: draft.currency, receipt: receipt ?? "",
      categoryId: form.categoryId, items: form.items.length ? JSON.stringify(form.items) : "",
    },
  });
}
