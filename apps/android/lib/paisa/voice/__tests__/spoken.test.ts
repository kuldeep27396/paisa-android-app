import { describe, expect, it } from "bun:test";
import { emptyDb, type Db } from "../../db";
import * as svc from "../../services";
import { refineDraft } from "../../ai/extract";
import type { VoiceContext } from "../context";
import { clearVoiceDraftSession, consumeSavedVoiceDraftIndices, makeVoiceDraftKey, markVoiceDraftSaved } from "../pendingEdit";
import { readSpoken, readSpokenMany, splitSpokenClauses, spokenIsComplete, spokenToInput, spokenTotalPaise } from "../spoken";

const TODAY = "2026-12-24";

function book() {
  let db: Db = svc.completeOnboarding(emptyDb(), "Meera");
  const meId = db.settings.meId ?? "";
  const add = (name: string) => {
    const made = svc.addPerson(db, { name });
    db = made.db;
    return made.person.id;
  };
  const rohan = add("Rohan Mehta");
  const priya = add("Priya Nair");
  const kabir = add("Kabir Shah");
  const flat = svc.createGroup(db, { name: "Flat", emoji: null, memberIds: [meId, rohan, priya] });
  db = flat.db;
  const trip = svc.createGroup(db, { name: "Trip", emoji: null, memberIds: [meId, rohan, priya, kabir] });
  db = trip.db;
  return { db, meId, rohan, priya, kabir, flat: flat.group.id, trip: trip.group.id, personal: svc.groups(db)[0]?.id ?? "" };
}

describe("a spoken split", () => {
  it("reads the amount, the people and the group from the sentence in the request", () => {
    const b = book();
    const heard = readSpoken(b.db, "I paid 1200 for dinner and this should be divided between Rohan and Priya", TODAY);
    expect(heard.draft.amountPaise).toBe(120_000);
    expect(heard.groupId).toBe(b.flat);
    expect(heard.participants).toEqual([b.rohan, b.priya]);
    expect(heard.draft.payerPersonId).toBeNull();
    expect(heard.draft.description).toBe("Dinner");
    expect(svc.categories(b.db).find((c) => c.id === heard.draft.categoryId)?.name).toBe("Food & Drink");
    expect(heard.draft.description?.toLowerCase()).not.toContain("rohan");
    expect(heard.draft.description?.toLowerCase()).not.toContain("divided");
    expect(spokenIsComplete(heard)).toBe(true);
  });

  it("includes me when I say so, or when only one other person is named", () => {
    const b = book();
    expect(readSpoken(b.db, "600 lunch split between me Rohan and Priya", TODAY).participants).toEqual([b.meId, b.rohan, b.priya]);
    expect(readSpoken(b.db, "400 coffee with Rohan", TODAY).participants).toEqual([b.meId, b.rohan]);
  });

  it("picks the smallest group that holds everyone named, and keeps the group it was asked from when that fits", () => {
    const b = book();
    expect(readSpoken(b.db, "900 cab between Rohan and Kabir", TODAY).groupId).toBe(b.trip);
    expect(readSpoken(b.db, "900 cab between Rohan and Priya", TODAY, b.trip).groupId).toBe(b.trip);
  });

  it("treats a count as a count, never as the amount", () => {
    const b = book();
    const heard = readSpoken(b.db, "split dinner between the three of us 1500", TODAY, b.flat);
    expect(heard.draft.amountPaise).toBe(150_000);
    expect(heard.participants).toEqual([]);
  });

  it("reports a name nobody in the book has, and cannot be saved until it is fixed", () => {
    const b = book();
    const heard = readSpoken(b.db, "800 pizza between Rohan and Zoya", TODAY);
    expect(heard.unknown).toEqual(["Zoya"]);
    expect(spokenIsComplete(heard)).toBe(false);
  });

  it("does not mistake a way to pay for a person", () => {
    const b = book();
    const heard = readSpoken(b.db, "250 groceries with cash", TODAY);
    expect(heard.unknown).toEqual([]);
    expect(heard.participants).toEqual([]);
  });

  it("keeps a named payer", () => {
    const b = book();
    const heard = readSpoken(b.db, "Rohan paid 300 for snacks between Rohan and Priya", TODAY);
    expect(heard.draft.payerPersonId).toBe(b.rohan);
  });

  it("becomes an equal split between only the people heard", () => {
    const b = book();
    const heard = readSpoken(b.db, "I paid 1200 for dinner divided between Rohan and Priya", TODAY);
    const input = spokenToInput(b.db, heard, TODAY);
    expect(input.payerPersonId).toBe(b.meId);
    expect(input.split.values).toEqual({ [b.meId]: 0, [b.rohan]: 1, [b.priya]: 1 });
    const { db, expense } = svc.createExpense(b.db, input);
    expect(expense.shares.find((s) => s.personId === b.rohan)?.owedPaise).toBe(60_000);
    expect(svc.expenses(db)).toHaveLength(1);
  });

  it("keeps missing amounts incomplete even if the model suggests ₹700", async () => {
    const b = book();
    const heard = readSpoken(b.db, "I paid for dinner yesterday", TODAY);
    expect(heard.draft.amountPaise).toBeNull();
    expect(spokenIsComplete(heard)).toBe(false);
    expect(() => spokenToInput(b.db, heard, TODAY)).toThrow("Enter an amount");

    const ctx: VoiceContext = {
      today: TODAY,
      meId: b.meId,
      groupId: heard.groupId,
      accounts: svc.accounts(b.db),
      categories: svc.categories(b.db),
      members: svc.people(b.db).filter((p) => !p.isMe),
    };
    const merged = await refineDraft(
      async () => '{"amount":700,"description":"dinner","account":null,"category":null,"date":"2026-12-20"}',
      heard.draft,
      ctx,
    );
    const refined = { ...heard, draft: merged };
    expect(refined.draft.amountPaise).toBeNull();
    expect(spokenIsComplete(refined)).toBe(false);
    expect(() => spokenToInput(b.db, refined, TODAY)).toThrow("Enter an amount");
  });

  it("keeps ₹1200 and yesterday's date even when the model disagrees, and keeps displayed/saved dates aligned", async () => {
    const b = book();
    const heard = readSpoken(b.db, "I paid 1200 for dinner yesterday", TODAY);
    const ctx: VoiceContext = {
      today: TODAY,
      meId: b.meId,
      groupId: heard.groupId,
      accounts: svc.accounts(b.db),
      categories: svc.categories(b.db),
      members: svc.people(b.db).filter((p) => !p.isMe),
    };
    const merged = await refineDraft(
      async () => '{"amount":999,"description":"dinner","account":null,"category":null,"date":"2026-01-01"}',
      heard.draft,
      ctx,
    );
    expect(merged.amountPaise).toBe(120_000);
    expect(merged.date).toBe("2026-12-23");
    expect(spokenToInput(b.db, { ...heard, draft: merged }, TODAY).date).toBe("2026-12-23");

    // Valid gap-fill date when transcript omitted one, and fallback to today when both are missing.
    const noDate = readSpoken(b.db, "I paid 500 for dinner", TODAY);
    expect(spokenToInput(b.db, noDate, TODAY).date).toBe(TODAY);
    const gapFilled = await refineDraft(
      async () => '{"amount":null,"description":"dinner","account":null,"category":null,"date":"2026-12-22"}',
      noDate.draft,
      ctx,
    );
    expect(gapFilled.date).toBe("2026-12-22");
    expect(spokenToInput(b.db, { ...noDate, draft: gapFilled }, TODAY).date).toBe("2026-12-22");
  });
});

describe("multiple expenses in one voice sentence", () => {
  it("splits multiple amount clauses without falsely splitting single expenses or participant lists", () => {
    expect(splitSpokenClauses("I paid 1200 for dinner yesterday and this should be divided between Rohan and Priya")).toHaveLength(1);
    expect(splitSpokenClauses("250 for bread and milk")).toHaveLength(1);
    expect(splitSpokenClauses("I have spent 100 in petrol and 250 in lunch and 80 in coffee")).toEqual([
      "I have spent 100 in petrol",
      "250 in lunch",
      "80 in coffee",
    ]);
  });

  it("parses multiple expenses, applies shared trailing split/date, and keeps per-clause splits separate", () => {
    const b = book();
    const shared = readSpokenMany(b.db, "I spent 100 on petrol and 250 on lunch split between Rohan and Priya", TODAY);
    expect(shared).toHaveLength(2);
    expect(shared[0].draft.amountPaise).toBe(10_000);
    expect(shared[1].draft.amountPaise).toBe(25_000);
    expect(shared[0].participants).toEqual([b.rohan, b.priya]);
    expect(shared[1].participants).toEqual([b.rohan, b.priya]);
    expect(spokenTotalPaise(shared)).toBe(35_000);
    expect(shared.every((item) => spokenIsComplete(item))).toBe(true);

    // Demo phrase wording: comma + "divide it between X and Y"
    const demo = readSpokenMany(b.db, "I spent 100 on petrol and 250 on lunch, divide it between Rohan and Priya", TODAY);
    expect(demo).toHaveLength(2);
    expect(demo[0].draft.amountPaise).toBe(10_000);
    expect(demo[1].draft.amountPaise).toBe(25_000);
    expect(demo[0].participants).toEqual([b.rohan, b.priya]);
    expect(demo[1].participants).toEqual([b.rohan, b.priya]);

    // Bare trailing date applies to every clause only when earlier clauses carry no date.
    const sharedDate = readSpokenMany(b.db, "100 petrol and 250 lunch yesterday", TODAY);
    expect(sharedDate).toHaveLength(2);
    expect(sharedDate[0].draft.date).toBe("2026-12-23");
    expect(sharedDate[1].draft.date).toBe("2026-12-23");

    const sharedSplitAndDate = readSpokenMany(b.db, "100 petrol and 250 lunch split between Rohan and Priya yesterday", TODAY);
    expect(sharedSplitAndDate).toHaveLength(2);
    expect(sharedSplitAndDate[0].participants).toEqual([b.rohan, b.priya]);
    expect(sharedSplitAndDate[1].participants).toEqual([b.rohan, b.priya]);
    expect(sharedSplitAndDate[0].draft.date).toBe("2026-12-23");
    expect(sharedSplitAndDate[1].draft.date).toBe("2026-12-23");

    const perClauseDates = readSpokenMany(b.db, "100 petrol yesterday and 250 lunch today", TODAY);
    expect(perClauseDates).toHaveLength(2);
    expect(perClauseDates[0].draft.date).toBe("2026-12-23");
    expect(perClauseDates[1].draft.date).toBe(TODAY);

    const distinct = readSpokenMany(b.db, "100 petrol with Rohan and 250 lunch with Priya", TODAY);
    expect(distinct).toHaveLength(2);
    expect(distinct[0].participants).toEqual([b.meId, b.rohan]);
    expect(distinct[1].participants).toEqual([b.meId, b.priya]);

    const hinglish = readSpokenMany(b.db, "100 ka petrol aur 200 ka khana", TODAY);
    expect(hinglish).toHaveLength(2);
    expect(hinglish[0].draft.amountPaise).toBe(10_000);
    expect(hinglish[1].draft.amountPaise).toBe(20_000);
  });

  it("tracks saved multi-draft edits by session and index without affecting sibling drafts", () => {
    clearVoiceDraftSession(99);
    markVoiceDraftSaved(makeVoiceDraftKey(99, 1));
    expect(consumeSavedVoiceDraftIndices(99, 3)).toEqual([1]);
    // Consumed once so refocusing without saving again is a no-op.
    expect(consumeSavedVoiceDraftIndices(99, 3)).toEqual([]);
    markVoiceDraftSaved(makeVoiceDraftKey(99, 0));
    clearVoiceDraftSession(99);
    expect(consumeSavedVoiceDraftIndices(99, 3)).toEqual([]);
  });
});
