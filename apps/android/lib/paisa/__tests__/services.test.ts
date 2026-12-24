import { describe, expect, it } from "bun:test";
import { emptyDb, type Db } from "../db";
import * as svc from "../services";

function setup() {
  let db: Db = svc.completeOnboarding(emptyDb(), "Meera");
  const meId = db.settings.meId ?? "";
  const rahul = svc.addPerson(db, { name: "Rahul" }); db = rahul.db;
  const anu = svc.addPerson(db, { name: "Anu" }); db = anu.db;
  const flat = svc.createGroup(db, { name: "Flat", emoji: "🏠", memberIds: [meId, rahul.person.id, anu.person.id] }); db = flat.db;
  return { db, meId, rahulId: rahul.person.id, anuId: anu.person.id, groupId: flat.group.id };
}
const equal = (ids: string[]) => ({ type: "equal" as const, values: Object.fromEntries(ids.map((id) => [id, 1])) });
const base = { accountId: null, categoryId: null, date: "2026-12-10", note: null, createdBy: "manual" as const };

describe("onboarding", () => {
  it("creates me, 15 categories, a default cash account and a Personal group with only me", () => {
    const db = svc.completeOnboarding(emptyDb(), "  Meera ");
    expect(svc.me(db)?.name).toBe("Meera");
    expect(svc.categories(db)).toHaveLength(15);
    expect(svc.accounts(db).filter((a) => a.isDefault)).toHaveLength(1);
    const personal = svc.groups(db)[0];
    expect(personal?.name).toBe("Personal");
    expect(svc.groupMembers(db, personal?.id ?? "").map((p) => p.isMe)).toEqual([true]);
    expect(db.settings.onboardingDone).toBe(true);
  });
  it("refuses an empty name", () => {
    expect(() => svc.completeOnboarding(emptyDb(), "   ")).toThrow(svc.RuleError);
  });
});

describe("expenses and balances", () => {
  it("splits 1000.00 three ways so the shares add up exactly and the others owe the payer", () => {
    const s = setup();
    const { db, expense } = svc.createExpense(s.db, { ...base, groupId: s.groupId, description: "Dinner", amountPaise: 100000, payerPersonId: s.meId, split: equal([s.meId, s.rahulId, s.anuId]) });
    expect(expense.shares.reduce((sum, sh) => sum + sh.owedPaise, 0)).toBe(100000);
    expect(expense.shares.find((sh) => sh.personId === s.meId)?.paidPaise).toBe(100000);
    const balances = svc.groupBalances(db, s.groupId);
    expect(Object.values(balances.net).reduce((a, b) => a + b, 0)).toBe(0);
    expect(svc.totalsForMe(db)).toMatchObject({ owedToMe: 66666, iOwe: 0 });
  });
  it("rejects a participant who is not in the group, and an amount of zero", () => {
    const s = setup();
    const outsider = svc.addPerson(s.db, { name: "Zoya" });
    expect(() => svc.createExpense(outsider.db, { ...base, groupId: s.groupId, description: "Cab", amountPaise: 5000, payerPersonId: s.meId, split: equal([s.meId, outsider.person.id]) })).toThrow(svc.RuleError);
    expect(() => svc.createExpense(s.db, { ...base, groupId: s.groupId, description: "Cab", amountPaise: 0, payerPersonId: s.meId, split: equal([s.meId]) })).toThrow();
  });
  it("an expense only the payer took part in changes nobody's balance", () => {
    const s = setup();
    const { db } = svc.createExpense(s.db, { ...base, groupId: s.groupId, description: "Chai", amountPaise: 2000, payerPersonId: s.meId, split: equal([s.meId]) });
    expect(svc.groupBalances(db, s.groupId).pairwise).toEqual([]);
  });
  it("deleting hides an expense from balances and undo brings it back", () => {
    const s = setup();
    const made = svc.createExpense(s.db, { ...base, groupId: s.groupId, description: "Rent", amountPaise: 90000, payerPersonId: s.rahulId, split: equal([s.meId, s.rahulId, s.anuId]) });
    const gone = svc.deleteExpense(made.db, made.expense.id);
    expect(svc.totalsForMe(gone).iOwe).toBe(0);
    expect(svc.totalsForMe(svc.restoreExpense(gone, made.expense.id)).iOwe).toBe(30000);
  });
  it("recording a payment of 420 clears a debt of 420", () => {
    const s = setup();
    const made = svc.createExpense(s.db, { ...base, groupId: s.groupId, description: "Movie", amountPaise: 84000, payerPersonId: s.meId, split: equal([s.meId, s.rahulId]) });
    expect(svc.groupBalances(made.db, s.groupId).pairwise).toEqual([{ fromPersonId: s.rahulId, toPersonId: s.meId, amountPaise: 42000 }]);
    const paid = svc.createSettlement(made.db, { groupId: s.groupId, fromPersonId: s.rahulId, toPersonId: s.meId, amountPaise: 42000, date: "2026-12-11", note: null });
    expect(svc.groupBalances(paid.db, s.groupId).pairwise).toEqual([]);
    expect(() => svc.createSettlement(made.db, { groupId: s.groupId, fromPersonId: s.meId, toPersonId: s.meId, amountPaise: 100, date: "2026-12-11", note: null })).toThrow(svc.RuleError);
  });
  it("simplify debts shows at most n-1 payments when the group turns it on", () => {
    const s = setup();
    let db = svc.createExpense(s.db, { ...base, groupId: s.groupId, description: "A", amountPaise: 30000, payerPersonId: s.meId, split: equal([s.rahulId]) }).db;
    db = svc.createExpense(db, { ...base, groupId: s.groupId, description: "B", amountPaise: 30000, payerPersonId: s.rahulId, split: equal([s.anuId]) }).db;
    expect(svc.groupBalances(db, s.groupId).shown).toHaveLength(2);
    db = svc.updateGroup(db, s.groupId, { simplifyDebts: true });
    expect(svc.groupBalances(db, s.groupId).shown).toEqual([{ fromPersonId: s.anuId, toPersonId: s.meId, amountPaise: 30000 }]);
  });
});

describe("things in use cannot be removed", () => {
  it("blocks removing a member or deleting a person who is on an expense, and never deletes me", () => {
    const s = setup();
    const { db } = svc.createExpense(s.db, { ...base, groupId: s.groupId, description: "Dinner", amountPaise: 9000, payerPersonId: s.meId, split: equal([s.meId, s.rahulId]) });
    expect(svc.memberBlocker(db, s.groupId, s.rahulId)).toContain("Dinner");
    expect(() => svc.removeMember(db, s.groupId, s.rahulId)).toThrow(svc.RuleError);
    expect(() => svc.deletePerson(db, s.rahulId)).toThrow(svc.RuleError);
    expect(() => svc.deletePerson(db, s.meId)).toThrow(svc.RuleError);
    const removed = svc.removeMember(db, s.groupId, s.anuId);
    expect(svc.deletePerson(removed, s.anuId).people.find((p) => p.id === s.anuId)?.deletedAt).not.toBeNull();
  });
  it("keeps exactly one default account and moves expenses when an account in use is deleted", () => {
    const s = setup();
    let db = svc.addAccount(s.db, { name: "HDFC Card", type: "card", last4: "4321", isDefault: true });
    expect(svc.accounts(db).filter((a) => a.isDefault).map((a) => a.name)).toEqual(["HDFC Card"]);
    const cash = svc.accounts(db).find((a) => a.name === "Cash");
    const hdfc = svc.accounts(db).find((a) => a.name === "HDFC Card");
    db = svc.createExpense(db, { ...base, accountId: cash?.id ?? null, groupId: s.groupId, description: "Sabzi", amountPaise: 12000, payerPersonId: s.meId, split: equal([s.meId]) }).db;
    expect(() => svc.deleteAccount(db, cash?.id ?? "")).toThrow(svc.RuleError);
    db = svc.deleteAccount(db, cash?.id ?? "", { reassign: true });
    expect(svc.expenses(db)[0]?.accountId).toBe(hdfc?.id ?? "");
    expect(() => svc.addAccount(db, { name: "X", type: "card", last4: "12", isDefault: false })).toThrow(svc.RuleError);
  });
  it("blocks deleting starter categories and categories in use; one budget per category", () => {
    const s = setup();
    expect(() => svc.deleteCategory(s.db, "cat-food")).toThrow(svc.RuleError);
    let db = svc.addCategory(s.db, { name: "Gym", emoji: "🏋️" });
    const gym = svc.categories(db).find((c) => c.name === "Gym");
    db = svc.setBudget(db, gym?.id ?? "", 200000);
    db = svc.setBudget(db, gym?.id ?? "", 300000);
    expect(db.budgets).toEqual([expect.objectContaining({ amountPaise: 300000 })]);
    expect(() => svc.deleteCategory(db, gym?.id ?? "")).toThrow(svc.RuleError);
    expect(svc.categories(svc.deleteCategory(svc.removeBudget(db, gym?.id ?? ""), gym?.id ?? ""))).toHaveLength(15);
  });
  it("a deleted group disappears from totals", () => {
    const s = setup();
    const { db } = svc.createExpense(s.db, { ...base, groupId: s.groupId, description: "Dinner", amountPaise: 9000, payerPersonId: s.meId, split: equal([s.meId, s.rahulId]) });
    expect(svc.totalsForMe(svc.deleteGroup(db, s.groupId)).owedToMe).toBe(0);
  });
});
