import { describe, expect, it } from "bun:test";
import { emptyDb, type Db } from "../../db";
import * as svc from "../../services";
import { readSpoken, spokenIsComplete, spokenToInput } from "../spoken";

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
});
