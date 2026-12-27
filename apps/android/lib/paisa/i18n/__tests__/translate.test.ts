import { describe, expect, it } from "bun:test";

import { HI } from "../hi";
import { makeTranslator } from "../translate";

const hi = makeTranslator(HI);

describe("Hindi", () => {
  it("translates fixed wording and leaves what it does not know in English", () => {
    expect(hi("Settings")).toBe("सेटिंग्स");
    expect(hi("Add expense")).toBe("खर्च जोड़ें");
    expect(hi("Goa trip")).toBe("Goa trip");
  });
  it("translates the selected day, month reminder and report dates", () => {
    expect(hi("Day 25")).toBe("25 तारीख़");
    expect(hi("Last month’s spending at 9 am on the day your month starts")).toContain("सुबह 9 बजे");
    expect(hi("Spent in 25 Nov – 24 Dec")).toBe("25 नवंबर – 24 दिसंबर में खर्च");
    expect(hi("25 Dec 2026 – 24 Jan 2027")).toBe("25 दिसंबर 2026 – 24 जनवरी 2027");
    expect(hi("Credit cards in 25 Dec 2026 – 24 Jan 2027")).toBe("25 दिसंबर 2026 – 24 जनवरी 2027 में क्रेडिट कार्ड");
    expect(hi("December 2026")).toBe("दिसंबर 2026");
    expect(hi("25 Nov – 24 Dec: you spent ₹500.00")).toBe("25 नवंबर – 24 दिसंबर: आपने ₹500.00 खर्च किए");
    expect(hi("You spent ₹400.00, 20% less than 25 Nov – 24 Dec. Uncategorised is your biggest category at 100% of spending (₹400.00)."))
      .toBe("आपने ₹400.00 खर्च किए, 25 नवंबर – 24 दिसंबर से 20% कम। सबसे ज़्यादा खर्च बिना श्रेणी पर हुआ: कुल खर्च का 100% (₹400.00)।");
  });
  it("keeps names and amounts inside a translated sentence", () => {
    expect(hi("Rohan Mehta owes you")).toBe("Rohan Mehta को आपको देना है");
    expect(hi("You owe Priya")).toBe("आपको Priya को देना है");
    expect(hi("Request ₹9,595.33 on UPI")).toBe("UPI पर ₹9,595.33 माँगें");
    expect(hi("Your spending in December")).toBe("दिसंबर में आपका खर्च");
    expect(hi("Confirm and delete")).toBe("पुष्टि करके हटाएँ");
    expect(hi("Retry opening")).toBe("फिर से खोलने की कोशिश करें");
    expect(hi("Send this photo to Paisa for reading")).toBe("पढ़ने के लिए यह फ़ोटो Paisa को भेजें");
    expect(hi("A local model, 378 MB.")).toBe("एक लोकल मॉडल, 378 MB।");
    expect(hi("Your saved records for this account could not be read. Nothing was changed.")).toBe("इस खाते के सहेजे गए रिकॉर्ड पढ़े नहीं जा सके। कुछ भी बदला नहीं गया।");
    expect(hi("Your saved records for this account could not be opened just now. Try again.")).toBe("इस खाते के सहेजे गए रिकॉर्ड अभी खोले नहीं जा सके। फिर से कोशिश करें।");
  });
  it("has no empty translations and every pattern keeps its changing parts", () => {
    expect(Object.values(HI.exact).every((value) => value.trim().length > 0)).toBe(true);
    for (const [from, to] of HI.patterns) {
      const parts = (text: string) => (text.match(/\{\d\}/g) ?? []).sort().join("");
      expect(parts(to)).toBe(parts(from));
    }
  });
});
