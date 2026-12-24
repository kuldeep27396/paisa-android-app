import { describe, expect, it } from "bun:test";
import type { CardOffer } from "../catalog";
import { CardFormError, cardFromForm, formFromCard, mergeCards, parsePercent, removeOwnCard, saveOwnCard } from "../custom";
import { rewardWith } from "../rewards";

const listed: CardOffer[] = [
  { id: "a", bank: "A Bank", name: "Alpha", basePercent: 1, percents: { dining: 5 }, where: "Partner apps" },
  { id: "b", bank: "B Bank", name: "Beta", basePercent: 1.5, percents: {}, where: "" },
];
const spend = { dining: 100_000, groceries: 0, transport: 0, bills: 0, shopping: 0, entertainment: 0, travel: 0, other: 200_000 };

describe("a card the person types in", () => {
  it("reads rates the way people type them", () => {
    expect(parsePercent("5")).toBe(5);
    expect(parsePercent(" 7.25% ")).toBe(7.25);
    expect(parsePercent("1,5")).toBe(1.5);
    expect(parsePercent("")).toBeNull();
  });
  it("refuses a rate that is not a percent from 0 to 100", () => {
    expect(() => parsePercent("abc")).toThrow(CardFormError);
    expect(() => parsePercent("-2")).toThrow(CardFormError);
    expect(() => parsePercent("120")).toThrow(CardFormError);
  });
  it("needs a name and nothing else", () => {
    expect(() => cardFromForm({ name: "  ", bank: "", base: "", rates: {} }, "own-1")).toThrow("Give the card a name");
    expect(cardFromForm({ name: "My card", bank: "", base: "", rates: {} }, "own-1")).toEqual({ id: "own-1", bank: "Your card", name: "My card", basePercent: 0, percents: {}, where: "Rates you entered" });
  });
  it("uses the typed rates in the savings sums", () => {
    const card = cardFromForm({ name: "Foodie", bank: "X Bank", base: "1", rates: { dining: "10%", travel: "" } }, "own-1");
    expect(card.percents).toEqual({ dining: 10 });
    // 10% of ₹1,000 + 1% of ₹2,000
    expect(rewardWith(card, spend)).toBe(10_000 + 2_000);
  });
  it("comes back onto the form as it was typed", () => {
    const form = { name: "Foodie", bank: "X Bank", base: "1.5", rates: { dining: "10" } };
    expect(formFromCard(cardFromForm(form, "own-1"))).toEqual(form);
  });
});

describe("the person's cards beside the listed ones", () => {
  const added: CardOffer = { id: "own-1", bank: "X Bank", name: "Foodie", basePercent: 1, percents: {}, where: "Rates you entered" };
  const changed: CardOffer = { ...listed[0], percents: { dining: 2 }, where: "Rates you entered" };

  it("puts an added card first and swaps in the person's figures for a listed card", () => {
    expect(mergeCards(listed, [added, changed]).map((card) => [card.id, card.percents.dining])).toEqual([["own-1", undefined], ["a", 2], ["b", undefined]]);
  });
  it("ticks a card when it is saved, once", () => {
    const first = saveOwnCard({ cardIds: ["b"] }, added);
    expect(first.cardIds).toEqual(["b", "own-1"]);
    const again = saveOwnCard(first, { ...added, basePercent: 2 });
    expect(again.cardIds).toEqual(["b", "own-1"]);
    expect(again.ownCards).toEqual([{ ...added, basePercent: 2 }]);
  });
  it("removes an added card and unticks it, but only resets a listed one", () => {
    const settings = { cardIds: ["own-1", "a"], ownCards: [added, changed] };
    expect(removeOwnCard(settings, "own-1", listed)).toEqual({ cardIds: ["a"], ownCards: [changed] });
    expect(removeOwnCard(settings, "a", listed)).toEqual({ cardIds: ["own-1", "a"], ownCards: [added] });
  });
});
