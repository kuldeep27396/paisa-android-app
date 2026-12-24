export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Sunday = 0 … Saturday = 6, matching `Date.getDay()`. */
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

export function nowIso(): string {
  return new Date().toISOString();
}

/** Local civil date as YYYY-MM-DD. */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function todayIso(now: Date = new Date()): string {
  return toIsoDate(now);
}

/** Noon is used as the time of day so that an hour of DST shift can never change the date. */
export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12, 0, 0);
}

export function addDaysIso(iso: string, days: number): string {
  return toIsoDate(new Date(parseIsoDate(iso).getTime() + days * 86_400_000));
}

export function addMonthsIso(iso: string, months: number): string {
  const base = parseIsoDate(iso);
  const lastDay = new Date(base.getFullYear(), base.getMonth() + months + 1, 0).getDate();
  return toIsoDate(new Date(base.getFullYear(), base.getMonth() + months, Math.min(base.getDate(), lastDay), 12));
}

/** The calendar month containing `iso`: first to last day, inclusive. */
export function monthRangeOf(iso: string): { from: string; to: string } {
  const first = `${iso.slice(0, 7)}-01`;
  return { from: first, to: addDaysIso(addMonthsIso(first, 1), -1) };
}

/** The Monday of the week containing `iso`. */
export function startOfWeekIso(iso: string): string {
  const shift = (parseIsoDate(iso).getDay() + 6) % 7;
  return addDaysIso(iso, -shift);
}

export function isValidIsoDate(iso: string): boolean {
  if (!ISO_DATE_REGEX.test(iso)) return false;
  return toIsoDate(parseIsoDate(iso)) === iso;
}
