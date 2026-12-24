import { describe, expect, it } from "bun:test";
import { emptyDb } from "../../db";
import * as svc from "../../services";
import { qrMatrix } from "../qr";
import { isValidUpiId, upiAmount, upiPayLink, upiRequestMessage } from "../upi";

describe("UPI IDs", () => {
  it("accepts name@bank and refuses anything else", () => {
    expect(isValidUpiId("rohan.mehta@okhdfcbank")).toBe(true);
    expect(isValidUpiId(" 9876543210@ybl ")).toBe(true);
    for (const bad of ["rohan", "rohan@", "@okaxis", "rohan mehta@okaxis", "rohan@ok axis", "rohan@gmail.com"]) expect(isValidUpiId(bad)).toBe(false);
  });
  it("stays optional on a person, but a wrong one is refused", () => {
    const db = svc.completeOnboarding(emptyDb(), "Meera");
    expect(svc.addPerson(db, { name: "Rahul" }).person.upiId).toBeNull();
    expect(svc.addPerson(db, { name: "Rahul", upiId: "  " }).person.upiId).toBeNull();
    expect(svc.addPerson(db, { name: "Rahul", upiId: " Rahul@okaxis " }).person.upiId).toBe("rahul@okaxis");
    expect(() => svc.addPerson(db, { name: "Rahul", upiId: "rahul" })).toThrow(svc.RuleError);
    const meId = db.settings.meId ?? "";
    expect(() => svc.updatePerson(db, meId, { upiId: "not an id" })).toThrow(svc.RuleError);
    expect(svc.me(svc.updatePerson(db, meId, { upiId: "meera@upi" }))?.upiId).toBe("meera@upi");
    expect(svc.me(svc.updatePerson(svc.updatePerson(db, meId, { upiId: "meera@upi" }), meId, { upiId: "" }))?.upiId).toBeNull();
  });
});

describe("UPI pay link", () => {
  it("carries the exact amount in rupees with two decimals", () => {
    expect(upiAmount(62000)).toBe("620.00");
    expect(upiAmount(21334)).toBe("213.34");
    expect(upiAmount(5)).toBe("0.05");
    expect(upiAmount(12345650)).toBe("123456.50");
    expect(() => upiAmount(0)).toThrow();
    expect(() => upiAmount(10.5)).toThrow();
  });
  it("fills in the payee, amount, rupees and a plain note", () => {
    const link = upiPayLink({ payeeUpiId: "rohan@okhdfcbank", payeeName: "Rohan Mehta", amountPaise: 62000, note: "Paisa: 🏠 Flat 4B" });
    expect(link).toBe("upi://pay?pa=rohan@okhdfcbank&pn=Rohan%20Mehta&am=620.00&cu=INR&tn=Paisa%20Flat%204B");
  });
  it("refuses a missing or wrong UPI ID", () => {
    expect(() => upiPayLink({ payeeUpiId: "", payeeName: "Rohan", amountPaise: 100, note: "" })).toThrow();
    expect(() => upiPayLink({ payeeUpiId: "rohan", payeeName: "Rohan", amountPaise: 100, note: "" })).toThrow();
  });
  it("spells the UPI ID and amount out in the request message", () => {
    const message = upiRequestMessage({ toName: "Rohan", amountText: "₹620.00", groupName: "Flat 4B", myUpiId: "meera@upi" });
    expect(message).toContain("₹620.00");
    expect(message).toContain("meera@upi");
  });
  it("draws as a square QR code", () => {
    const matrix = qrMatrix(upiPayLink({ payeeUpiId: "meera@upi", payeeName: "Meera", amountPaise: 62000, note: "Paisa Flat" }));
    expect(matrix.length).toBeGreaterThanOrEqual(21);
    expect(matrix.every((row) => row.length === matrix.length)).toBe(true);
    expect(matrix[0]?.slice(0, 7).every(Boolean)).toBe(true);
  });
});
