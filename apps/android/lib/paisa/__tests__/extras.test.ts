import { describe, expect, it } from "bun:test";

import { readBackup, writeBackup } from "../backup/backup";
import { emptyDb, type Db } from "../db";
import { splitByItems, ItemsError } from "../domain/items";
import * as x from "../extras";
import { ImportError, parseCsv, readDate, readImport } from "../import/csvImport";
import * as insights from "../insights";
import * as svc from "../services";

const equal = (ids: string[]) => ({ type: "equal" as const, values: Object.fromEntries(ids.map((id) => [id, 1])) });
const base = { accountId: null, categoryId: null, note: null, createdBy: "manual" as const };

function setup() {
  let db: Db = svc.completeOnboarding(emptyDb(), "Ananya");
  const meId = db.settings.meId ?? "";
  const rohan = svc.addPerson(db, { name: "Rohan" }); db = rohan.db;
  const priya = svc.addPerson(db, { name: "Priya" }); db = priya.db;
  const flat = svc.createGroup(db, { name: "Flat", emoji: "🏠", memberIds: [meId, rohan.person.id, priya.person.id] }); db = flat.db;
  const trip = svc.createGroup(db, { name: "Goa", emoji: null, memberIds: [meId, rohan.person.id] }); db = trip.db;
  return { db, meId, rohanId: rohan.person.id, priyaId: priya.person.id, flatId: flat.group.id, tripId: trip.group.id, personalId: db.settings.defaultGroupId ?? "" };
}
const spend = (db: Db, groupId: string, payer: string, paise: number, ids: string[], date = "2026-12-01", description = "Thing") =>
  svc.createExpense(db, { ...base, groupId, description, amountPaise: paise, payerPersonId: payer, date, split: equal(ids) });

describe("repeating expenses", () => {
  it("writes rent again each month, catching up after the app stayed closed", () => {
    const s = setup();
    const rent = spend(s.db, s.flatId, s.meId, 3000000, [s.meId, s.rohanId, s.priyaId], "2026-10-31", "Rent");
    let db = x.repeatExpense(rent.db, rent.expense.id, "monthly").db;
    expect(x.runRecurring(db, "2026-11-29")).toBe(db);
    db = x.runRecurring(db, "2027-01-31");
    const dates = svc.groupExpenses(db, s.flatId).map((e) => e.date).sort();
    // The 31st stays the 31st after the short month.
    expect(dates).toEqual(["2026-10-31", "2026-11-30", "2026-12-31", "2027-01-31"]);
    expect(svc.groupExpenses(db, s.flatId).every((e) => e.amountPaise === 3000000 && e.shares.length === 3)).toBe(true);
    expect(x.runRecurring(db, "2027-01-31")).toBe(db);
  });
  it("repeats weekly and yearly from the first date", () => {
    expect(x.occurrenceDate({ frequency: "weekly", startDate: "2026-12-21" }, 2)).toBe("2027-01-04");
    expect(x.occurrenceDate({ frequency: "yearly", startDate: "2024-02-29" }, 1)).toBe("2025-02-28");
  });
  it("writes nothing while paused, and does not back-fill on resume", () => {
    const s = setup();
    const wifi = spend(s.db, s.flatId, s.meId, 99900, [s.meId, s.rohanId], "2026-09-05", "Wifi");
    let db = x.repeatExpense(wifi.db, wifi.expense.id, "monthly").db;
    const id = db.recurring[0]?.id ?? "";
    db = x.setRecurringPaused(db, id, true, "2026-09-06");
    db = x.runRecurring(db, "2026-12-20");
    expect(svc.groupExpenses(db, s.flatId)).toHaveLength(1);
    db = x.runRecurring(x.setRecurringPaused(db, id, false, "2026-12-20"), "2027-01-05");
    expect(svc.groupExpenses(db, s.flatId).map((e) => e.date).sort()).toEqual(["2026-09-05", "2027-01-05"]);
  });
  it("pauses itself when someone in the split has left the group, and stops when deleted", () => {
    const s = setup();
    const one = spend(s.db, s.tripId, s.meId, 50000, [s.meId, s.rohanId], "2026-12-01");
    let db = x.repeatExpense(one.db, one.expense.id, "weekly").db;
    db = { ...db, members: db.members.filter((m) => !(m.groupId === s.tripId && m.personId === s.rohanId)) };
    db = x.runRecurring(db, "2026-12-31");
    expect(svc.groupExpenses(db, s.tripId)).toHaveLength(1);
    expect(db.recurring[0]?.paused).toBe(true);
    expect(x.deleteRecurring(db, db.recurring[0]?.id ?? "").recurring).toHaveLength(0);
  });
});

describe("duplicate", () => {
  it("copies an expense with its split, dated today", () => {
    const s = setup();
    const first = svc.createExpense(s.db, { ...base, groupId: s.flatId, description: "Dinner", amountPaise: 90000, payerPersonId: s.rohanId, date: "2026-12-01", split: { type: "exact", values: { [s.meId]: 20000, [s.rohanId]: 30000, [s.priyaId]: 40000 } } });
    const { expense } = x.duplicateExpense(first.db, first.expense.id, "2026-12-21");
    expect(expense.date).toBe("2026-12-21");
    expect(expense.id).not.toBe(first.expense.id);
    expect(expense.shares.map((sh) => sh.owedPaise).sort()).toEqual([20000, 30000, 40000]);
    expect(expense.payerPersonId).toBe(s.rohanId);
  });
});

describe("one friend across groups", () => {
  it("nets what Rohan owes me in the flat against what I owe him on the trip, and settles the lot", () => {
    const s = setup();
    let db = spend(s.db, s.flatId, s.meId, 150000, [s.meId, s.rohanId, s.priyaId]).db; // Rohan owes me 500
    db = spend(db, s.tripId, s.rohanId, 40000, [s.meId, s.rohanId]).db; // I owe Rohan 200
    const view = x.friendView(db, s.rohanId);
    expect(view.netPaise).toBe(30000);
    expect(view.groups).toEqual([{ groupId: s.flatId, netPaise: 50000 }, { groupId: s.tripId, netPaise: -20000 }]);
    const settled = x.settleFriend(db, s.rohanId, "2026-12-21", "UPI");
    expect(settled.settlementIds).toHaveLength(2);
    expect(x.friendView(settled.db, s.rohanId)).toEqual({ netPaise: 0, groups: [] });
    expect(x.friendView(settled.db, s.priyaId).netPaise).toBe(50000);
    expect(x.friendView(x.undoSettlements(settled.db, settled.settlementIds), s.rohanId).netPaise).toBe(30000);
    expect(() => x.settleFriend(settled.db, s.rohanId, "2026-12-21", null)).toThrow(svc.RuleError);
  });
});

describe("backup reminder", () => {
  it("stays quiet with no expenses, speaks up 30 days after the last backup, and can be put off a week", () => {
    const s = setup();
    expect(x.backupReminderDue(s.db, "2030-01-01")).toBe(false);
    let db = spend(s.db, s.personalId, s.meId, 5000, [s.meId]).db;
    db = x.markBackedUp(db, "2026-12-01T10:00:00.000Z");
    expect(x.backupReminderDue(db, "2026-12-30")).toBe(false);
    expect(x.backupReminderDue(db, "2026-12-31")).toBe(true);
    db = x.snoozeBackupReminder(db, "2026-12-31");
    expect(x.backupReminderDue(db, "2027-01-06")).toBe(false);
    expect(x.backupReminderDue(db, "2027-01-07")).toBe(true);
    expect(x.backupReminderDue(x.markBackedUp(db, "2027-01-07T08:00:00.000Z"), "2027-01-08")).toBe(false);
  });
  it("counts from the first expense when there has never been a backup", () => {
    const s = setup();
    const db = spend(s.db, s.personalId, s.meId, 5000, [s.meId]).db;
    const made = db.expenses[0]?.createdAt.slice(0, 10) ?? "";
    expect(x.backupReminderDue(db, made)).toBe(false);
    expect(x.backupReminderDue(db, "2099-01-01")).toBe(true);
  });
});

describe("group summary and trips", () => {
  it("writes who owes whom as a message", () => {
    const s = setup();
    const db = spend(s.db, s.flatId, s.meId, 150000, [s.meId, s.rohanId, s.priyaId]).db;
    const text = x.groupSummaryText(db, s.flatId);
    expect(text).toContain("🏠 Flat");
    expect(text).toContain("Total spent: ₹1,500.00 (1 expense)");
    expect(text).toContain("Rohan owes Ananya ₹500.00");
    expect(text).toContain("Priya owes Ananya ₹500.00");
    expect(x.groupSummaryText(s.db, s.flatId)).toContain("Everyone is settled up.");
  });
  it("totals a trip per person, and refuses dates that run backwards", () => {
    const s = setup();
    expect(x.tripSummary(s.db, s.tripId)).toBeNull();
    let db = svc.updateGroup(s.db, s.tripId, { tripStart: "2026-12-24", tripEnd: "2026-12-27" });
    db = spend(db, s.tripId, s.meId, 100000, [s.meId, s.rohanId]).db;
    db = spend(db, s.tripId, s.rohanId, 30000, [s.rohanId]).db;
    const trip = x.tripSummary(db, s.tripId);
    expect(trip?.days).toBe(4);
    expect(trip?.totalPaise).toBe(130000);
    expect(trip?.perPerson).toEqual([{ personId: s.rohanId, sharePaise: 80000, paidPaise: 30000 }, { personId: s.meId, sharePaise: 50000, paidPaise: 100000 }]);
    expect(() => svc.updateGroup(s.db, s.tripId, { tripStart: "2026-12-27", tripEnd: "2026-12-24" })).toThrow(svc.RuleError);
    expect(x.tripSummary(svc.updateGroup(db, s.tripId, { tripStart: null, tripEnd: null }), s.tripId)).toBeNull();
  });
});

describe("split by items", () => {
  const item = (name: string, rupees: number, personIds: string[]) => ({ id: name, name, amountPaise: rupees * 100, personIds });
  it("charges each person for what they had and spreads tax and tip in proportion", () => {
    const { totalPaise, owed } = splitByItems([item("Beer", 600, ["a"]), item("Pizza", 900, ["a", "b", "c"]), item("Juice", 300, ["b"])], 18000);
    // Subtotals a 900, b 600, c 300; 180 extra goes 90 / 60 / 30.
    expect(owed).toEqual({ a: 99000, b: 66000, c: 33000 });
    expect(totalPaise).toBe(198000);
  });
  it("always adds up to the total, to the paisa", () => {
    const { totalPaise, owed } = splitByItems([item("Thali", 100, ["a", "b", "c"]), item("Lassi", 55, ["a", "b"])], 1001);
    expect(Object.values(owed).reduce((sum, v) => sum + v, 0)).toBe(totalPaise);
    expect(totalPaise).toBe(16501);
  });
  it("refuses an item nobody had, and an empty bill", () => {
    expect(() => splitByItems([item("Naan", 40, [])], 0)).toThrow(ItemsError);
    expect(() => splitByItems([], 0)).toThrow(ItemsError);
  });
});

describe("income", () => {
  it("reports income, my share and the same dates in Insights across payday", () => {
    const s = setup();
    let db = svc.updateSettings(s.db, { monthStartDay: 25 });
    db = x.addIncome(db, { source: "Salary", amountPaise: 100000, date: "2026-11-25", note: null }).db;
    db = spend(db, s.personalId, s.meId, 10000, [s.meId], "2026-11-24").db;
    db = spend(db, s.personalId, s.meId, 20000, [s.meId], "2026-11-25").db;
    db = spend(db, s.flatId, s.meId, 60000, [s.meId, s.rohanId], "2026-12-24").db;
    db = spend(db, s.personalId, s.meId, 40000, [s.meId], "2026-12-25").db;
    expect(x.monthMoney(db, "2026-12-10")).toEqual({ incomePaise: 100000, spentPaise: 50000, leftPaise: 50000 });
    expect(x.monthMoney(db, "2026-12-25")).toEqual({ incomePaise: 0, spentPaise: 40000, leftPaise: -40000 });
    expect(insights.monthSummary(db, "2026-12-25")).toContain("20% less than 25 Nov – 24 Dec");
    expect(insights.monthSummary(db, "2027-02-10")).toContain("25 Jan – 24 Feb");
    expect(x.monthMoney(svc.updateSettings(db, { monthStartDay: 1 }), "2026-12-10").spentPaise).toBe(70000);
  });

  it("shows what is left after my spending in the month", () => {
    const s = setup();
    let db = x.addIncome(s.db, { source: "Salary", amountPaise: 8500000, date: "2026-12-01", note: null }).db;
    db = x.addIncome(db, { source: "Old", amountPaise: 100000, date: "2026-11-30", note: null }).db;
    db = spend(db, s.flatId, s.meId, 300000, [s.meId, s.rohanId, s.priyaId], "2026-12-10").db;
    expect(x.monthMoney(db, "2026-12-01")).toEqual({ incomePaise: 8500000, spentPaise: 100000, leftPaise: 8400000 });
    const gone = x.deleteIncome(db, x.incomes(db)[0]?.id ?? "");
    expect(x.monthMoney(gone, "2026-12-01").incomePaise).toBe(0);
    expect(() => x.addIncome(db, { source: "x", amountPaise: 0, date: "2026-12-01", note: null })).toThrow(svc.RuleError);
  });
});

describe("spreadsheet import", () => {
  it("reads quoted cells, day-first dates and rupee amounts", () => {
    expect(parseCsv('a,"b, ""c"""\r\n1,2\n')).toEqual([["a", 'b, "c"'], ["1", "2"]]);
    expect(readDate("5/1/2026")).toBe("2026-01-05");
    expect(readDate("31-02-2026")).toBeNull();
    const read = readImport("Date,Description,Amount,Category\n21/12/2026,\"Dinner, drinks\",\"₹1,250.50\",Food\nbad,Tea,10,\n2026-12-20,Free,0,\n2026-12-19,,45,Nope\n");
    expect(read.rows).toEqual([
      { date: "2026-12-21", description: "Dinner, drinks", amountPaise: 125050, category: "Food", note: null },
      { date: "2026-12-19", description: "Expense", amountPaise: 4500, category: "Nope", note: null },
    ]);
    expect(read.skipped.map((sk) => sk.line)).toEqual([3, 4]);
    expect(() => readImport("Name,Cost\nTea,10\n")).toThrow(ImportError);
  });
  it("uses my share from a Paisa export, adds each row as my own expense, skips repeats and can be undone", () => {
    const s = setup();
    const read = readImport("Date,Group,Description,Amount,Paid by,Category,Paid with,My share,Split,Note\n2026-12-01,Flat,Dinner,900.00,Rohan,Groceries,,300.00,equal,'=not a formula\n2026-12-02,Flat,Tea,20.00,Me,,,20.00,equal,\n");
    expect(read.rows[0]).toMatchObject({ amountPaise: 30000, note: "=not a formula" });
    const done = x.importExpenses(s.db, read.rows, s.personalId);
    expect(done.ids).toHaveLength(2);
    const first = svc.groupExpenses(done.db, s.personalId).find((e) => e.description === "Dinner");
    expect(first).toMatchObject({ amountPaise: 30000, payerPersonId: s.meId, createdBy: "import" });
    expect(first?.categoryId).toBe(svc.categories(done.db).find((c) => c.name === "Groceries")?.id);
    expect(svc.totalsForMe(done.db)).toMatchObject({ owedToMe: 0, iOwe: 0 });
    const again = x.importExpenses(done.db, read.rows, s.personalId);
    expect(again).toMatchObject({ ids: [], duplicates: 2 });
    expect(svc.groupExpenses(x.undoImport(done.db, done.ids), s.personalId)).toHaveLength(0);
  });
});

describe("phone reminders", () => {
  it("plans nothing unless turned on", () => {
    const s = setup();
    const db = spend(s.db, s.flatId, s.meId, 150000, [s.meId, s.rohanId, s.priyaId]).db;
    expect(x.planReminders(db, new Date(2026, 11, 2, 8))).toEqual([]);
  });
  it("reminds me 14 days after the last activity with a friend who owes me, then weekly, with the current amount", () => {
    const s = setup();
    let db = spend(s.db, s.flatId, s.meId, 135000, [s.meId, s.rohanId, s.priyaId], "2026-12-01").db;
    db = svc.updateSettings(db, { remindOwed: true });
    const plan = x.planReminders(db, new Date(2026, 11, 2, 8));
    expect(plan.map((p) => p.title).sort()).toEqual(["Priya still owes you ₹450.00", "Rohan still owes you ₹450.00"]);
    expect(plan[0]?.at).toEqual(new Date(2026, 11, 15, 10));
    expect(plan[0]?.route).toBe(`/friend/${plan[0]?.id.slice(5)}`);
    // Opening the app later does not push it away; once past, it moves a week on.
    expect(x.planReminders(db, new Date(2026, 11, 14, 23))[0]?.at).toEqual(new Date(2026, 11, 15, 10));
    expect(x.planReminders(db, new Date(2026, 11, 15, 11))[0]?.at).toEqual(new Date(2026, 11, 22, 10));
    const paid = x.settleFriend(db, s.rohanId, "2026-12-03", null).db;
    expect(x.planReminders(paid, new Date(2026, 11, 4, 8)).map((p) => p.title)).toEqual(["Priya still owes you ₹450.00"]);
  });
  it("plans the month's spending for 9am on the 1st, with my share", () => {
    const s = setup();
    let db = svc.createExpense(s.db, { ...base, categoryId: "cat-food", groupId: s.flatId, description: "Dinner", amountPaise: 300000, payerPersonId: s.meId, date: "2026-12-10", split: equal([s.meId, s.rohanId, s.priyaId]) }).db;
    db = svc.updateSettings(db, { monthSummary: true });
    const [note] = x.planReminders(db, new Date(2026, 11, 20, 8));
    expect(note?.title).toBe("December: you spent ₹1,000.00");
    expect(note?.body).toContain("₹1,000.00");
    expect(note?.at).toEqual(new Date(2027, 0, 1, 9));
    expect(note?.monthStart).toBe("2026-12-01");
    expect(x.planReminders(db, new Date(2027, 0, 1, 8, 59))).toEqual([note!]);
    expect(x.planReminders(db, new Date(2027, 0, 5, 8))).toEqual([]);
  });
  it("keeps the just-ended month until 9 am, even after recording spending on payday", () => {
    const s = setup();
    let db = svc.updateSettings(s.db, { monthSummary: true, monthStartDay: 25 });
    db = spend(db, s.flatId, s.meId, 60000, [s.meId, s.rohanId], "2026-12-24").db;
    const [previous] = x.planReminders(db, new Date(2026, 11, 24, 20));
    expect(previous).toMatchObject({
      title: "25 Nov – 24 Dec: you spent ₹300.00", at: new Date(2026, 11, 25, 9),
      route: "/insights", monthStart: "2026-11-25",
    });
    db = spend(db, s.personalId, s.meId, 10000, [s.meId], "2026-12-25").db;
    const before = x.planReminders(db, new Date(2026, 11, 25, 8, 59, 59));
    expect(before).toHaveLength(2);
    expect(before[0]).toEqual(previous);
    expect(before[1]).toMatchObject({ monthStart: "2026-12-25", at: new Date(2027, 0, 25, 9), title: "25 Dec 2026 – 24 Jan 2027: you spent ₹100.00" });
    expect(x.planReminders(db, new Date(2026, 11, 25, 9))).toEqual(before.slice(1));
    expect(x.planReminders(svc.updateSettings(db, { monthSummary: false }), new Date(2026, 11, 25, 8))).toEqual([]);
  });
  it("reschedules on a changed payday and uses the last day of short months", () => {
    const s = setup();
    const db = spend(s.db, s.personalId, s.meId, 10000, [s.meId], "2026-02-10").db;
    const now = new Date(2026, 1, 15, 10);
    const enabled = svc.updateSettings(db, { monthSummary: true, monthStartDay: 25 });
    expect(x.planReminders(enabled, now)[0]?.at).toEqual(new Date(2026, 1, 25, 9));
    expect(x.planReminders(svc.updateSettings(enabled, { monthStartDay: 31 }), now)[0]).toMatchObject({
      monthStart: "2026-01-31", at: new Date(2026, 1, 28, 9),
    });
  });
  it("opens the summary date and ignores invalid, repeated or future route dates", () => {
    const today = "2026-12-25";
    expect(insights.insightsDate("2026-11-25", today)).toBe("2026-11-25");
    for (const invalid of [undefined, ["2026-11-25"], "2026-02-29", "2027-01-25", "no date"]) {
      expect(insights.insightsDate(invalid, today)).toBe(today);
    }
  });
});

describe("backup keeps the new records", () => {
  it("round-trips repeating expenses and income, and still opens an older backup without them", async () => {
    const s = setup();
    const rent = spend(s.db, s.flatId, s.meId, 3000000, [s.meId, s.rohanId], "2026-12-01", "Rent");
    let db = x.repeatExpense(rent.db, rent.expense.id, "monthly").db;
    db = x.addIncome(db, { source: "Salary", amountPaise: 8500000, date: "2026-12-01", note: null }).db;
    const randomBytes = (n: number) => new Uint8Array(n);
    const back = await readBackup(await writeBackup(db, { exportedAt: "x", randomBytes }));
    expect(back.recurring).toHaveLength(1);
    expect(back.incomes[0]?.source).toBe("Salary");
    const { recurring: _r, incomes: _i, ...old } = db;
    const older = await readBackup(JSON.stringify({ app: "paisa", kind: "backup", backupVersion: 1, exportedAt: "x", data: old }));
    expect(older.recurring).toEqual([]);
    expect(older.incomes).toEqual([]);
  });
});
