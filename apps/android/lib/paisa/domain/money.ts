export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export interface CurrencyFormat {
  code: string;
  symbol: string;
  grouping: 'indian' | 'western';
}

export const INR: CurrencyFormat = { code: 'INR', symbol: '₹', grouping: 'indian' };

export const CURRENCIES: readonly CurrencyFormat[] = [
  INR,
  { code: 'USD', symbol: '$', grouping: 'western' },
  { code: 'EUR', symbol: '€', grouping: 'western' },
  { code: 'GBP', symbol: '£', grouping: 'western' },
  { code: 'AED', symbol: 'AED ', grouping: 'western' },
  { code: 'SGD', symbol: 'S$', grouping: 'western' },
  { code: 'AUD', symbol: 'A$', grouping: 'western' },
  { code: 'CAD', symbol: 'C$', grouping: 'western' },
];

/** ₹10,000 crore (10^13 paise). Far below 2^53, so every amount stays an exact integer. */
export const MAX_PAISE = 10_000_000_000_000;

/** Strict positive safe-integer check within the shared phone/server minor-unit cap. */
export const isValidAmountMinor = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_PAISE;

/** Strict non-negative safe-integer check for individual split shares. */
export const isValidShareMinor = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_PAISE;

/** Parse user text ("250", "2,500.50", "₹1,999", ".5") into integer paise. */
export function parseToPaise(input: string): number {
  if (input.includes('-')) throw new MoneyError('Enter an amount');
  const cleaned = input.replace(/[^0-9.]/g, '');
  if (cleaned === '' || cleaned === '.' || !/^\d*\.?\d*$/.test(cleaned)) {
    throw new MoneyError('Enter an amount');
  }
  const [wholeRaw, fracRaw = ''] = cleaned.split('.');
  if (fracRaw.length > 2) throw new MoneyError('Use at most two decimal places');
  const paise = Number(wholeRaw || '0') * 100 + Number(fracRaw.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(paise) || paise > MAX_PAISE) throw new MoneyError('Amount is too large');
  return paise;
}

/** Inverse of `parseToPaise`, for pre-filling form inputs: 25050 -> "250.50". */
export function paiseToInputValue(paise: number): string {
  const abs = Math.abs(paise);
  return `${paise < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function groupDigits(digits: string, grouping: 'indian' | 'western'): string {
  if (digits.length <= 3) return digits;
  if (grouping === 'indian') {
    return `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${digits.slice(-3)}`;
  }
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface FormatPaiseOptions {
  showSymbol?: boolean;
}

export function formatPaise(paise: number, currency: CurrencyFormat = INR, options: FormatPaiseOptions = {}): string {
  const abs = Math.abs(Math.round(paise));
  const body = `${groupDigits(Math.floor(abs / 100).toString(), currency.grouping)}.${String(abs % 100).padStart(2, '0')}`;
  return `${paise < 0 ? '−' : ''}${options.showSymbol === false ? '' : currency.symbol}${body}`;
}
