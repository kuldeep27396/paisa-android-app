import { describe, expect, it } from "bun:test";

import { emptyDb, type Db } from "../../db";
import * as svc from "../../services";
import type { Generate } from "../ai/guard";
import { aiParseExpense, readAiFields } from "../aiParser";
import type { VoiceContext } from "../context";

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
  const flat = svc.createGroup(db, { name: "Flat", emoji: null, memberIds: [meId, rohan, priya] });
  db = flat.db;
  return { db, meId, rohan, priya, flat: flat.group.id, personal: svc.groups(db)[0]?.id ?? "" };
}

function ctxFor(db: Db, groupId: string | null): VoiceContext {
  return {
    today: TODAY,
    meId: db.settings.meId ?? "",
    groupId,
    accounts: svc.accounts(db),
    categories: svc.categories(db),
    members: svc.people(db).filter((p) => !p.isMe),
  };
}

describe("aiParseExpense", () => {
  it("parses amount, description, payer, category, account and date from the model's JSON", async () => {
    const b = book();
    const ctx = ctxFor(b.db, b.flat);
    const generate: Generate = async () => JSON.stringify({
      amount: 1200,
      description: "dinner",
      payer: "rohan mehta",
      category: "Food & Drink",
      account: null,
      date: "2026-12-23",
    });
    const draft = await aiParseExpense(generate, "I paid 1200 for dinner with Rohan yesterday", ctx);
    expect(draft).not.toBeNull();
    expect(draft?.amountPaise).toBe(120000);
    expect(draft?.description).toBe("Dinner");
    expect(draft?.payerPersonId).toBe(b.rohan);
    expect(draft?.categoryId).not.toBeNull();
    expect(draft?.date).toBe("2026-12-23");
  });

  it("returns null when the model's reply is not valid JSON", async () => {
    const b = book();
    const ctx = ctxFor(b.db, b.flat);
    const generate: Generate = async () => "not json at all";
    const draft = await aiParseExpense(generate, "anything", ctx);
    expect(draft).toBeNull();
  });

  it("returns null when the model names nobody as payer", async () => {
    const b = book();
    const ctx = ctxFor(b.db, b.flat);
    const generate: Generate = async () => JSON.stringify({ amount: 500, description: "tea", payer: "nobody", category: null, account: null, date: null });
    const draft = await aiParseExpense(generate, "500 for tea", ctx);
    expect(draft).not.toBeNull();
    expect(draft?.amountPaise).toBe(50000);
    expect(draft?.payerPersonId).toBeNull();
  });

  it("returns null when the model gives no amount", async () => {
    const b = book();
    const ctx = ctxFor(b.db, b.flat);
    const generate: Generate = async () => JSON.stringify({ amount: null, description: "dinner", payer: null, category: null, account: null, date: null });
    const draft = await aiParseExpense(generate, "dinner", ctx);
    expect(draft).toBeNull();
  });
});

describe("readAiFields", () => {
  it("grounds names against this book and rejects unknown ones", async () => {
    const b = book();
    const ctx = ctxFor(b.db, b.flat);
    const reply = JSON.stringify({
      amount: 300.5,
      description: "coffee",
      payer: "Priya Nair",
      category: "Food & Drink",
      account: null,
      date: "2026-12-24",
    });
    const fields = readAiFields(reply, ctx);
    expect(fields.amountPaise).toBe(30050);
    expect(fields.description).toBe("Coffee");
    expect(fields.payerPersonId).toBe(b.priya);
    expect(fields.date).toBe("2026-12-24");

    const invalid = readAiFields(JSON.stringify({ amount: -10, description: "x", payer: "Ghost", category: "Fake", account: "Nope", date: "2026-99-99" }), ctx);
    expect(invalid.amountPaise).toBeNull();
    expect(invalid.payerPersonId).toBeNull();
    expect(invalid.categoryId).toBeNull();
    expect(invalid.accountId).toBeNull();
    expect(invalid.date).toBeNull();
  });
});
