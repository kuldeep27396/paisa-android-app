/** What kind of spending an expense is, as far as a card's rewards care. */
export type SpendKind = 'dining' | 'groceries' | 'transport' | 'bills' | 'shopping' | 'entertainment' | 'travel' | 'other';

export const SPEND_KINDS: readonly SpendKind[] = ['dining', 'groceries', 'transport', 'bills', 'shopping', 'entertainment', 'travel', 'other'];

export const SPEND_KIND_LABEL: Record<SpendKind, string> = {
  dining: 'Eating out', groceries: 'Groceries', transport: 'Transport', bills: 'Bills', shopping: 'Shopping',
  entertainment: 'Entertainment', travel: 'Travel', other: 'Everything else',
};

/**
 * One credit card as Paisa knows it: only its name and what it gives back. Paisa never asks for, reads or stores a
 * card number, expiry date or anything else printed on the card.
 */
export interface CardOffer {
  id: string;
  bank: string;
  name: string;
  /** Percent back on spending that earns nothing special. */
  basePercent: number;
  /** Percent back by kind of spending, where it is higher than the base. */
  percents: Partial<Record<SpendKind, number>>;
  /** The condition behind the higher rates, in plain words. */
  where: string;
}

/**
 * The starter list, used until the server sends its own (GET /api/v1/card-offers).
 * These rates are approximate and were not checked against each bank's current terms: banks change them, cap them
 * per month and tie them to particular shops and apps. The screens say so wherever a figure from this list is shown.
 */
export const CARD_CATALOG: readonly CardOffer[] = [
  { id: 'sbi-cashback', bank: 'SBI Card', name: 'Cashback SBI Card', basePercent: 1, percents: { shopping: 5, dining: 5, travel: 5, entertainment: 5, bills: 0 }, where: 'Higher rate on online spending' },
  { id: 'hdfc-millennia', bank: 'HDFC Bank', name: 'Millennia', basePercent: 1, percents: { shopping: 5, dining: 5, entertainment: 5, transport: 5 }, where: 'Higher rate on a set of partner apps and shops' },
  { id: 'hdfc-swiggy', bank: 'HDFC Bank', name: 'Swiggy HDFC Bank', basePercent: 1, percents: { dining: 10, groceries: 10, shopping: 5, travel: 5 }, where: 'Highest rate on Swiggy and Instamart; lower on other online spending' },
  { id: 'amazon-icici', bank: 'ICICI Bank', name: 'Amazon Pay ICICI', basePercent: 1, percents: { shopping: 5, bills: 2 }, where: 'Highest rate on Amazon for Prime members; bills paid through Amazon Pay' },
  { id: 'flipkart-axis', bank: 'Axis Bank', name: 'Flipkart Axis Bank', basePercent: 1, percents: { shopping: 5, travel: 5, dining: 4 }, where: 'Highest rate on Flipkart and Cleartrip; partner apps for food' },
  { id: 'axis-ace', bank: 'Axis Bank', name: 'ACE', basePercent: 1.5, percents: { bills: 5, dining: 4, transport: 4 }, where: 'Bills paid through Google Pay; partner apps for food and cabs' },
  { id: 'airtel-axis', bank: 'Axis Bank', name: 'Airtel Axis Bank', basePercent: 1, percents: { bills: 10, dining: 10, groceries: 10 }, where: 'Bills paid through the Airtel Thanks app; partner apps for food and groceries' },
  { id: 'hsbc-live-plus', bank: 'HSBC', name: 'Live+', basePercent: 1.5, percents: { dining: 10, groceries: 10 }, where: 'Dining, food delivery and groceries' },
  { id: 'tata-neu-infinity', bank: 'HDFC Bank', name: 'Tata Neu Infinity', basePercent: 1.5, percents: { groceries: 5, shopping: 5 }, where: 'Higher rate at Tata brands such as BigBasket and Croma' },
  { id: 'bpcl-sbi-octane', bank: 'SBI Card', name: 'BPCL SBI Card Octane', basePercent: 0.25, percents: { transport: 7.25, groceries: 2.5, dining: 2.5, entertainment: 2.5 }, where: 'Highest rate on fuel at BPCL pumps' },
];
