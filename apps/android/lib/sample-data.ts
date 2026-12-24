import { emptyDb, type Db } from "@/lib/paisa/db";
import * as x from "@/lib/paisa/extras";
import * as svc from "@/lib/paisa/services";
import { addDaysIso } from "@/lib/paisa/utils/date";

type Row = [daysAgo: number, group: "flat" | "trip" | "me", description: string, rupees: number, payer: "me" | "rohan" | "priya" | "kabir", category: string];

const ROWS: Row[] = [
  [0, "me", "Tea and snacks", 80, "me", "cat-food"],
  [0, "flat", "Vegetables", 640, "priya", "cat-groceries"],
  [1, "flat", "Electricity bill", 2340, "me", "cat-utilities"],
  [2, "me", "Petrol", 1200, "me", "cat-transport"],
  [3, "flat", "Dinner at Truffles", 1860, "rohan", "cat-food"],
  [5, "flat", "Grocery store", 1475, "me", "cat-groceries"],
  [6, "me", "Metro card", 500, "me", "cat-transport"],
  [8, "me", "Movie tickets", 720, "me", "cat-entertainment"],
  [10, "flat", "Wifi", 999, "rohan", "cat-utilities"],
  [12, "me", "Pharmacy", 365, "me", "cat-health"],
  [14, "flat", "Cook's salary", 6000, "me", "cat-housing"],
  [17, "me", "Jio recharge", 349, "me", "cat-mobile"],
  [19, "flat", "Groceries", 2210, "priya", "cat-groceries"],
  [24, "trip", "Beach shack lunch", 3200, "me", "cat-food"],
  [25, "trip", "Scooter rental", 2400, "kabir", "cat-transport"],
  [26, "trip", "Villa stay", 14500, "rohan", "cat-travel"],
  [27, "trip", "Flights", 18600, "me", "cat-travel"],
  [31, "me", "Petrol", 1500, "me", "cat-transport"],
  [33, "flat", "Electricity bill", 2110, "me", "cat-utilities"],
  [36, "me", "Shoes", 2999, "me", "cat-shopping"],
  [40, "flat", "Grocery store", 1890, "priya", "cat-groceries"],
  [44, "flat", "Cook's salary", 6000, "me", "cat-housing"],
  [47, "me", "Swiggy", 430, "me", "cat-food"],
  [52, "flat", "Dinner out", 2250, "me", "cat-food"],
  [58, "me", "Petrol", 1300, "me", "cat-transport"],
  [63, "flat", "Electricity bill", 1980, "rohan", "cat-utilities"],
  [70, "flat", "Groceries", 2600, "me", "cat-groceries"],
  [75, "flat", "Cook's salary", 6000, "me", "cat-housing"],
  [96, "me", "Birthday gift", 1500, "me", "cat-gifts"],
  [104, "flat", "Groceries", 2300, "priya", "cat-groceries"],
  [130, "flat", "Grocery store", 2050, "me", "cat-groceries"],
  [135, "me", "Petrol", 1100, "me", "cat-transport"],
];

/**
 * A made-up book for store screenshots: invented people and expenses, dated back from today.
 * It is only ever held in memory (see `setSampleMode` in the store) and never touches what is saved on the phone.
 */
export function buildSampleDb(today: string): Db {
  let db = svc.completeOnboarding(emptyDb(), "Ananya");
  const meId = db.settings.meId ?? "";
  db = svc.updatePerson(db, meId, { upiId: "ananya@exampleupi" });
  const add = (name: string) => {
    const result = svc.addPerson(db, { name, upiId: `${name.split(" ")[0]?.toLowerCase()}@exampleupi` });
    db = result.db;
    return result.person.id;
  };
  const people = { me: meId, rohan: add("Rohan Mehta"), priya: add("Priya Nair"), kabir: add("Kabir Shah") };
  const group = (name: string, emoji: string, memberIds: string[]) => {
    const result = svc.createGroup(db, { name, emoji, memberIds });
    db = result.db;
    return result.group.id;
  };
  const groups = {
    me: db.settings.defaultGroupId ?? "",
    flat: group("Flat 4B", "🏠", [people.me, people.rohan, people.priya]),
    trip: group("Goa trip", "🏖️", [people.me, people.rohan, people.kabir]),
  };
  const cash = svc.accounts(db)[0]?.id ?? null;
  for (const [daysAgo, where, description, rupees, payer, categoryId] of ROWS) {
    const groupId = groups[where];
    const members = svc.groupMembers(db, groupId);
    db = svc.createExpense(db, {
      groupId, description, amountPaise: rupees * 100, payerPersonId: people[payer],
      accountId: payer === "me" ? cash : null, categoryId, date: addDaysIso(today, -daysAgo),
      split: { type: "equal", values: Object.fromEntries(members.map((member) => [member.id, 1])) },
      note: null, createdBy: "manual",
    }).db;
  }
  db = svc.createSettlement(db, { groupId: groups.flat, fromPersonId: people.rohan, toPersonId: people.me, amountPaise: 150000, date: addDaysIso(today, -4), note: null }).db;
  db = svc.setBudget(db, "cat-food", 300000);
  db = svc.setBudget(db, "cat-groceries", 400000);
  db = svc.setBudget(db, "cat-transport", 250000);
  db = svc.updateGroup(db, groups.trip, { tripStart: addDaysIso(today, -27), tripEnd: addDaysIso(today, -24) });
  const salary = svc.groupExpenses(db, groups.flat).filter((e) => e.description === "Cook's salary").sort((a, b) => b.date.localeCompare(a.date))[0];
  if (salary) db = x.repeatExpense(db, salary.id, "monthly").db;
  db = x.addIncome(db, { source: "Salary", amountPaise: 8500000, date: `${today.slice(0, 7)}-01`, note: null }).db;
  // Made-up cards, so a store screenshot never shows a real bank's name.
  const ownCards = [
    { id: "own-sample-everyday", bank: "Your card", name: "Everyday Cashback", basePercent: 2, percents: { dining: 10, groceries: 10, bills: 10 }, where: "Rates you entered" },
    { id: "own-sample-travel", bank: "Your card", name: "Travel Plus", basePercent: 2, percents: { transport: 7.5, travel: 5, shopping: 5, entertainment: 5 }, where: "Rates you entered" },
  ];
  return svc.updateSettings(db, { ownCards, cardIds: ownCards.map((card) => card.id), defaultGroupId: groups.flat, lastBackupAt: `${addDaysIso(today, -3)}T09:00:00.000Z` });
}
