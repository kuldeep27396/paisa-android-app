import { parseToPaise } from '@/lib/paisa/domain/money';
import { isValidIsoDate } from '@/lib/paisa/utils/date';

export interface UpiOcrReading {
  amountPaise: number | null;
  utr: string | null;
}

export interface ReceiptOcrReading {
  title: string | null;
  amountPaise: number | null;
  date: string | null;
  categoryHint: string | null;
}

const MONTHS: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

const MAX_PAISE = 10_000_000_00; // ₹1 crore safety ceiling

/** Converts common OCR digit confusions inside a numeric token (e.g. O→0, I/l→1, S→5). */
function fixOcrDigits(raw: string): string {
  return raw
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8');
}

function toSafePaise(raw: string): number | null {
  try {
    let cleaned = raw
      .trim()
      .replace(/^(?:₹|Rs\.?|Re\.?|INR)\s*/i, '')
      .replace(/\/-$/, '')
      .replace(/\s*\.\s*/g, '.')
      .replace(/,\s*(\d{2})$/, '.$1') // European/OCR comma-as-decimal: "420,50" -> "420.50"
      .replace(/[, ]+/g, '');
    if (!cleaned || !/\d/.test(cleaned)) return null;
    const paise = parseToPaise(cleaned);
    return paise > 0 && paise <= MAX_PAISE ? paise : null;
  } catch {
    return null;
  }
}

const UTR_LABEL = /(?:utr|rrn|upi\s*(?:ref(?:erence)?|txn|transaction)?(?:\s*(?:id|no\.?|number))?|ref(?:erence)?\s*(?:no\.?|id|number)|txn\s*(?:id|no\.?)|transaction\s*(?:id|no\.?))/i;
const UTR_DIGITS_TOKEN = /([0-9OoIl|SsBb][0-9OoIl|SsBb ]{10,16}[0-9OoIl|SsBb])/;
const STANDALONE_12 = /(?<!\d)(\d{12})(?!\d)/g;
const GROUPED_12 = /(?<!\d)(\d{4}[ \t\-]\d{4}[ \t\-]\d{4})(?!\d)/g;

const CURRENCY_AMOUNT = /(?:₹|Rs\.?|Re\.?|INR)\s*([0-9][0-9, ]*(?:\s*[.,]\s*[0-9]{1,2})?)(?:\/-)?/gi;
const SLASH_AMOUNT = /(?<!\d)([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*\/-/g;
const DECIMAL_AMOUNT = /(?<!\d)([0-9][0-9,]*(?:\s*\.\s*[0-9]{2}))(?!\d)/g;

function extractUtrFromWindow(windowText: string): string | null {
  const match = windowText.match(UTR_DIGITS_TOKEN);
  if (!match) return null;
  const digits = fixOcrDigits(match[1]).replace(/\D/g, '');
  return digits.length === 12 ? digits : null;
}

function isPhoneOrMaskLine(line: string): boolean {
  return /(?:\+91|\b[6-9]\d{9}\b|x{2,}\s*\d{2,4}|\*{2,}\s*\d{2,4}|\ba\/c\b|card\s*(?:no\.?|num|ending|xx|\*\*)|account\s*(?:no\.?|num|ending|xx|\*\*))/i.test(line);
}

/**
 * Extracts a 12-digit UPI reference (UTR/RRN) and rupee amount from OCR text of a
 * GPay / PhonePe / Paytm / BHIM / CRED / bank payment confirmation screenshot.
 */
export function parseUpiOcrText(text: string): UpiOcrReading {
  if (!text.trim()) return { amountPaise: null, utr: null };
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);

  // 1. Prefer a 12-digit number right next to (or on the line after) a UTR/UPI/RRN/Ref label.
  let utr: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const labelMatch = lines[i].match(UTR_LABEL);
    if (!labelMatch) continue;
    const afterLabel = lines[i].slice((labelMatch.index ?? 0) + labelMatch[0].length);
    utr = extractUtrFromWindow(afterLabel) ?? (i + 1 < lines.length ? extractUtrFromWindow(lines[i + 1]) : null);
    if (utr) break;
  }

  // 2. Fallback: grouped 4-4-4 digits or standalone 12-digit sequence (never a longer number).
  if (!utr) {
    const compact = lines.join('\n');
    for (const match of compact.matchAll(GROUPED_12)) {
      const digits = match[1].replace(/\D/g, '');
      if (digits.length === 12) {
        utr = digits;
        break;
      }
    }
  }
  if (!utr) {
    const compact = lines.join('\n');
    for (const match of compact.matchAll(STANDALONE_12)) {
      utr = match[1];
      break;
    }
  }

  // 3. Extract amount, ignoring phone numbers, masked accounts, and UTR lines.
  let amountPaise: number | null = null;
  const amountLines = lines.filter((line) => !isPhoneOrMaskLine(line) && (!utr || !line.includes(utr)));

  for (const line of amountLines) {
    for (const match of line.matchAll(CURRENCY_AMOUNT)) {
      const candidate = toSafePaise(match[1]);
      if (candidate !== null) {
        amountPaise = candidate;
        break;
      }
    }
    if (amountPaise !== null) break;
  }
  if (amountPaise === null) {
    for (const line of amountLines) {
      for (const match of line.matchAll(SLASH_AMOUNT)) {
        const candidate = toSafePaise(match[1]);
        if (candidate !== null) {
          amountPaise = candidate;
          break;
        }
      }
      if (amountPaise !== null) break;
    }
  }
  if (amountPaise === null) {
    const joined = amountLines.join('\n');
    const paid = joined.match(/(?:paid|amount|debited|sent|transferred)\s*(?:to[^\n]*)?[:\-]?\s*(?:₹|Rs\.?|INR)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
    if (paid) amountPaise = toSafePaise(paid[1]);
  }
  if (amountPaise === null) {
    for (const line of amountLines) {
      for (const match of line.matchAll(DECIMAL_AMOUNT)) {
        const candidate = toSafePaise(match[1]);
        if (candidate !== null) {
          amountPaise = candidate;
          break;
        }
      }
      if (amountPaise !== null) break;
    }
  }
  // Last-resort fallback when OCR dropped the ₹ symbol and decimals (e.g. "Paid to Rohan\n1,250\nCompleted").
  if (amountPaise === null) {
    for (const line of amountLines) {
      const standalone = line.match(/^([1-9][0-9,]{0,9}(?:\.[0-9]{1,2})?)$/);
      if (!standalone) continue;
      const rawDigits = standalone[1].replace(/,/g, '');
      if (/^(?:201[5-9]|202\d|203[0-5])$/.test(rawDigits)) continue;
      const candidate = toSafePaise(standalone[1]);
      if (candidate !== null) {
        amountPaise = candidate;
        break;
      }
    }
  }

  return { amountPaise, utr };
}

const STRONG_TOTAL_LABEL = /\b(?:grand\s*total|net\s*(?:payable|amount|total)|amount\s*(?:payable|due|paid)|bill\s*(?:total|amount)|final\s*(?:total|amount)|total\s*(?:payable|due|amount|bill|\(?\s*incl\.?(?:\s*of)?\s*(?:all\s*)?(?:tax|gst|taxes)\s*\)?)|to\s*pay)\b/i;
const WEAK_TOTAL_LABEL = /\b(?:total|payable|amount\s*paid)\b/i;
const EXCLUDED_TOTAL_LINE = /\b(?:sub\s*-?\s*total|subtotal|cgst|sgst|igst|ugst|taxable|vat|cess|discount|disc\.?|round\s*-?\s*off|change|tendered|cash\s*rec(?:eived|d)?|balance|you\s*saved|savings|total\s*(?:qty|quantity|items?|discount|tax|gst|savings|units?|mrp)|gst\s*(?:@|amount|total|%|extra)?|mrp\s*total|loyalty|points|card\s*no|ref|utr|invoice\s*no|bill\s*no|order\s*no)\b/i;
const TOTAL_EXCLUDED_EVEN_IF_STRONG = /\b(?:sub\s*-?\s*total|subtotal|total\s*(?:qty|quantity|items?|discount|tax|gst|savings|units?|mrp)|mrp\s*total|cgst|sgst|igst|ugst|round\s*-?\s*off|cash\s*rec(?:eived|d)?|tendered|change\s*due|you\s*saved|savings)\b/i;

function isExcludedTotal(line: string, isStrong: boolean): boolean {
  if (TOTAL_EXCLUDED_EVEN_IF_STRONG.test(line)) return true;
  if (isStrong) return false;
  return EXCLUDED_TOTAL_LINE.test(line) || /\b(?:gst|tax)\b/i.test(line);
}

function extractAmountFromLine(line: string): number | null {
  for (const regex of [CURRENCY_AMOUNT, SLASH_AMOUNT, DECIMAL_AMOUNT]) {
    regex.lastIndex = 0;
    const matches = [...line.matchAll(regex)];
    if (matches.length > 0) {
      // On receipt total lines, the rightmost amount is almost always the value.
      for (let i = matches.length - 1; i >= 0; i--) {
        const candidate = toSafePaise(matches[i][1]);
        if (candidate !== null) return candidate;
      }
    }
  }
  // Plain integer/decimal right at the end of a labeled total line (e.g. "Grand Total 420" or "420")
  const trailing = line.match(/(?:^|\s)([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*$/);
  if (trailing) return toSafePaise(trailing[1]);
  return null;
}

function scoreAndExtractTotal(lines: string[]): number | null {
  let strongBest: number | null = null;
  let weakBest: number | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isStrong = STRONG_TOTAL_LABEL.test(line);
    const isWeak = !isStrong && WEAK_TOTAL_LABEL.test(line);
    if (!isStrong && !isWeak) continue;
    if (isExcludedTotal(line, isStrong)) continue;

    // Try the label line first (text after label), then the very next line (common on thermal receipts).
    const labelRegex = isStrong ? STRONG_TOTAL_LABEL : WEAK_TOTAL_LABEL;
    const match = line.match(labelRegex);
    const afterLabel = match ? line.slice((match.index ?? 0) + match[0].length) : line;
    let amount = extractAmountFromLine(afterLabel);
    if (amount === null && i + 1 < lines.length && !isExcludedTotal(lines[i + 1], false)) {
      // Only take the next line if it looks mostly like a standalone amount.
      if (/^(?:₹|Rs\.?|Re\.?|INR)?\s*[0-9][0-9, ]*(?:\s*[.,]\s*[0-9]{1,2})?(?:\/-)?$/i.test(lines[i + 1])) {
        amount = toSafePaise(lines[i + 1]);
      }
    }
    if (amount === null) continue;

    if (isStrong) strongBest = strongBest === null ? amount : Math.max(strongBest, amount);
    else weakBest = weakBest === null ? amount : Math.max(weakBest, amount);
  }

  if (strongBest !== null) return strongBest;
  if (weakBest !== null) return weakBest;

  // Last-resort fallback: largest currency/decimal amount on a non-excluded line.
  let best: number | null = null;
  for (const line of lines) {
    if (isExcludedTotal(line, false) || isPhoneOrMaskLine(line)) continue;
    for (const regex of [CURRENCY_AMOUNT, SLASH_AMOUNT, DECIMAL_AMOUNT]) {
      regex.lastIndex = 0;
      for (const match of line.matchAll(regex)) {
        const candidate = toSafePaise(match[1]);
        if (candidate !== null && (best === null || candidate > best)) best = candidate;
      }
    }
  }
  return best;
}

function validReceiptDate(candidate: string): string | null {
  if (!isValidIsoDate(candidate)) return null;
  const year = Number(candidate.slice(0, 4));
  return year >= 2015 && year <= 2035 ? candidate : null;
}

function extractReceiptDate(text: string): string | null {
  // YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD
  const iso = text.match(/(?<!\d)(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?!\d)/);
  if (iso) {
    const valid = validReceiptDate(`${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`);
    if (valid) return valid;
  }
  // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (2- or 4-digit year)
  const dmy = text.match(/(?<!\d)(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})(?!\d)/);
  if (dmy) {
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const valid = validReceiptDate(`${year}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`);
    if (valid) return valid;
  }
  // DD MMM YYYY / DD-MMM-YYYY / 25th Dec, 2026
  const dmyNamed = text.match(/(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s\-\/]+([A-Za-z]{3,9}),?[\s\-\/]+(\d{2,4})(?!\d)/);
  if (dmyNamed) {
    const month = MONTHS[dmyNamed[2].toLowerCase()];
    if (month) {
      const year = dmyNamed[3].length === 2 ? `20${dmyNamed[3]}` : dmyNamed[3];
      const valid = validReceiptDate(`${year}-${month}-${dmyNamed[1].padStart(2, '0')}`);
      if (valid) return valid;
    }
  }
  // MMM DD, YYYY (e.g. Dec 25, 2026)
  const mdyNamed = text.match(/\b([A-Za-z]{3,9})[\s\-]+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)/);
  if (mdyNamed) {
    const month = MONTHS[mdyNamed[1].toLowerCase()];
    if (month) {
      const valid = validReceiptDate(`${mdyNamed[3]}-${month}-${mdyNamed[2].padStart(2, '0')}`);
      if (valid) return valid;
    }
  }
  return null;
}

const SKIP_TITLE_LINE = /^(?:tax\s*invoice|cash\s*memo|retail\s*invoice|duplicate|original|copy|invoice|receipt|bill\s*(?:no|number|date)?|welcome|thank\s*you|gstin|gst\s*no|fssai|cin|pan|tin|sac|hsn|ph(?:one)?|tel|mob(?:ile)?|email|e-mail|www\.|http|date|time|table|order|kot|token|cashier|server|waiter|customer|guest|op(?:erator)?|store\s*no|terminal|pos)\b/i;
const ADDRESS_LINE = /\b(?:road|rd\.?|street|st\.?|nagar|sector|plot|floor|opp\.?|near|behind|cross|main|layout|phase|block|building|bldg|pin(?:code)?|bangalore|bengaluru|mumbai|delhi|hyderabad|chennai|pune|kolkata|india)\b|\b\d{6}\b/i;

function extractReceiptTitle(lines: string[]): string | null {
  for (const raw of lines.slice(0, 10)) {
    const line = raw.replace(/^[|*=_\-#\s]+|[|*=_\-#\s]+$/g, '').replace(/\s+/g, ' ').trim();
    if (line.length < 3 || line.length > 60) continue;
    if (SKIP_TITLE_LINE.test(line)) continue;
    if (ADDRESS_LINE.test(line)) continue;
    if (/^\d+$/.test(line.replace(/[\s\-+:/().]/g, ''))) continue;
    if (!/[A-Za-z]{2,}/.test(line)) continue;
    return line;
  }
  return null;
}

const CATEGORY_RULES: [string, RegExp][] = [
  ['Groceries', /\b(?:mart|supermarket|grocery|kirana|fresh|bigbasket|blinkit|zepto|instamart|dmart|d-mart|reliance\s*fresh|more\s*megastore|spencer|natures\s*basket|vegetables?|milk|fruits?|dairy)\b/i],
  ['Food & Drink', /\b(?:restaurant|cafe|coffee|bakery|kitchen|bistro|hotel|dhaba|biryani|pizza|burger|zomato|swiggy|bar|pub|food|dining|canteen|tea|chai|starbucks|mcdonald|kfc|domino|subway|haldiram|saravana|udupi|sweets|tiffin)\b/i],
  ['Transport', /\b(?:uber|ola|rapido|metro|rail|irctc|fuel|petrol|diesel|hpcl|bpcl|ioc|indian\s*oil|parking|toll|fastag|cab|auto|taxi|bmtc|best)\b/i],
  ['Health', /\b(?:pharmacy|medical|hospital|clinic|apollo|medplus|1mg|pharmeasy|lab|diagnostic|doctor|dental|tablet|medicine|chemist|wellness)\b/i],
  ['Bills & Utilities', /\b(?:electricity|broadband|wifi|jio|airtel|vodafone|vi\b|bsnl|recharge|water\s*bill|gas\s*bill|indane|bharatgas|hp\s*gas|utility|bescom|msedcl|tata\s*power)\b/i],
  ['Entertainment', /\b(?:cinema|movie|pvr|inox|cinepolis|bookmyshow|theatre|concert|game|bowling|netflix|spotify|multiplex)\b/i],
  ['Travel', /\b(?:flight|airline|indigo|air\s*india|vistara|akasa|spicejet|makemytrip|goibibo|agoda|oyo|resort|hostel|booking\.com|treebo|fabhotel)\b/i],
  ['Shopping', /\b(?:store|mall|apparel|fashion|myntra|ajio|amazon|flipkart|croma|reliance\s*digital|decathlon|ikea|footwear|electronics|zudio|westside|pantaloons|trends)\b/i],
];

function guessCategory(text: string): string | null {
  for (const [category, pattern] of CATEGORY_RULES) {
    if (pattern.test(text)) return category;
  }
  return null;
}

/**
 * Pure rule-based extraction from OCR text of an Indian receipt or shop bill.
 * Works offline with zero model overhead; the optional on-device model only fills gaps.
 */
export function parseReceiptOcrText(text: string): ReceiptOcrReading {
  if (!text.trim()) return { title: null, amountPaise: null, date: null, categoryHint: null };
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);

  return {
    title: extractReceiptTitle(lines),
    amountPaise: scoreAndExtractTotal(lines),
    date: extractReceiptDate(text),
    categoryHint: guessCategory(text),
  };
}
