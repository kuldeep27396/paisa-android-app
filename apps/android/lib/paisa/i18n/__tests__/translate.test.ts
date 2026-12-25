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
