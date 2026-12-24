/** UPI works in rupees only. */
export const UPI_CURRENCY = 'INR';

const UPI_ID = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$/i;

/** A UPI ID looks like name@bank. This checks the shape only; nobody can tell from here whether it exists. */
export const isValidUpiId = (value: string): boolean => UPI_ID.test(value.trim());

/** Rupees with exactly two decimals and no grouping, the form UPI apps expect: 62000 paise is "620.00". */
export function upiAmount(amountPaise: number): string {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new Error('Enter an amount more than zero');
  return `${Math.floor(amountPaise / 100)}.${String(amountPaise % 100).padStart(2, '0')}`;
}

/** UPI apps are strict about the name and note: plain letters, digits and spaces only, and short. */
const plain = (text: string, max: number): string =>
  text.normalize('NFKD').replace(/[^A-Za-z0-9 .-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

export interface UpiRequest {
  /** UPI ID of the person receiving the money. */
  payeeUpiId: string;
  payeeName: string;
  amountPaise: number;
  note: string;
}

/**
 * The standard UPI link. Opened on a phone it starts a UPI app with the payee, amount and note filled in;
 * drawn as a QR code it can be scanned by any UPI app. The payment itself happens in that app.
 */
export function upiPayLink({ payeeUpiId, payeeName, amountPaise, note }: UpiRequest): string {
  const id = payeeUpiId.trim();
  if (!isValidUpiId(id)) throw new Error('That does not look like a UPI ID');
  const parts = [`pa=${id}`, `pn=${encodeURIComponent(plain(payeeName, 40) || 'Friend')}`, `am=${upiAmount(amountPaise)}`, `cu=${UPI_CURRENCY}`];
  const cleanNote = plain(note, 40);
  if (cleanNote) parts.push(`tn=${encodeURIComponent(cleanNote)}`);
  return `upi://pay?${parts.join('&')}`;
}

/** The message sent to someone who owes money. The UPI ID and amount are spelled out, since chat apps do not make the link tappable. */
export function upiRequestMessage(input: { toName: string; amountText: string; groupName: string; myUpiId: string }): string {
  return `Hi ${input.toName}, your share for ${input.groupName} comes to ${input.amountText}. You can pay me on UPI at ${input.myUpiId.trim()} from any UPI app. Thanks!`;
}
