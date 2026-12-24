import { describe, expect, it } from "bun:test";
import { makeCategory, makeExpense } from "@/lib/paisa/test/fixtures";
import type { CardOffer } from "../catalog";
import { cardReport, kindOfCategory, paidByKind, rewardWith, rewardWithBest } from "../rewards";

const food = makeCategory({ id: "food", name: "Food & Drink" });
const rent = makeCategory({ id: "rent", name: "Housing" });
const hobby = makeCategory({ id: "hobby", name: "Pottery class", isCustom: true });
const DEC = { from: "2026-12-01", to: "2026-12-31" };

const flat: CardOffer = { id: "flat", bank: "A", name: "Flat", basePercent: 1.5, percents: {}, where: "" };
const diner: CardOffer = { id: "diner", bank: "B", name: "Diner", basePercent: 1, percents: { dining: 10 }, where: "" };
const fuel: CardOffer = { id: "fuel", bank: "C", name: "Fuel", basePercent: 0.25, percents: { transport: 7.25 }, where: "" };

describe("what counts as card spending", () => {
  it("counts the whole bill I paid, not just my share, and nothing other people paid", () => {
    const expenses = [
      makeExpense("a", "me", 120_000, ["me", "alice"], { categoryId: "food", date: "2026-12-10" }),
      makeExpense("b", "alice", 90_000, ["me", "alice"], { categoryId: "food", date: "2026-12-11" }),
      makeExpense("c", "me", 50_000, ["me", "alice"], { categoryId: "food", date: "2026-11-30" }),
    ];
    expect(paidByKind(expenses, [food], "me", DEC).dining).toBe(120_000);
  });
  it("leaves rent out and puts a made-up category under everything else", () => {
    expect(kindOfCategory(rent)).toBeNull();
    expect(kindOfCategory(hobby)).toBe("other");
    const expenses = [
      makeExpense("a", "me", 2_000_000, ["me", "alice"], { categoryId: "rent", date: "2026-12-01" }),
      makeExpense("b", "me", 40_000, ["me", "alice"], { categoryId: null, date: "2026-12-02" }),
    ];
    const spend = paidByKind(expenses, [rent], "me", DEC);
    expect(Object.values(spend).reduce((a, b) => a + b, 0)).toBe(40_000);
    expect(spend.other).toBe(40_000);
  });
});

describe("what a card would have given back", () => {
  const spend = { dining: 100_000, groceries: 0, transport: 40_000, bills: 0, shopping: 0, entertainment: 0, travel: 0, other: 60_000 };
  it("uses the card's rate for each kind and rounds down to the paisa", () => {
    // ₹1,000 at 10% + ₹400 at 1% + ₹600 at 1%
    expect(rewardWith(diner, spend)).toBe(10_000 + 400 + 600);
    // 7.25% of ₹400 = ₹29; 0.25% of ₹1,600 = ₹4
    expect(rewardWith(fuel, spend)).toBe(2_900 + 250 + 150);
    expect(rewardWith(flat, { ...spend, dining: 33 })).toBe(0 + 600 + 900);
  });
  it("takes the best card for each kind when I have several", () => {
    expect(rewardWithBest([diner, flat], spend)).toBe(10_000 + 600 + 900);
    expect(rewardWithBest([], spend)).toBe(0);
  });
  it("suggests the one card that adds the most to mine, and none when nothing adds", () => {
    const report = cardReport(spend, [flat, diner, fuel], ["flat"]);
    expect(report.bestPaise).toBe(3_000);
    expect(report.suggestion?.card.id).toBe("diner");
    expect(report.suggestion?.extraPaise).toBe(10_000 - 1_500);
    expect(cardReport(spend, [flat, diner, fuel], ["flat", "diner", "fuel"]).suggestion).toBeNull();
  });
  it("says which of my cards to use for what", () => {
    const report = cardReport(spend, [flat, diner, fuel], ["flat", "diner", "fuel"]);
    expect(report.useFor.map((line) => [line.kind, line.card.id])).toEqual([["dining", "diner"], ["transport", "fuel"], ["other", "flat"]]);
  });
});
