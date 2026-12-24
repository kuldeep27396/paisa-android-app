import type { Account, AccountType, Category } from '@/lib/paisa/domain/types';

/** Words that point at a starter category. Custom categories match on the words of their name. */
const CATEGORY_KEYWORDS: Record<string, readonly string[]> = {
  'cat-food': ['food', 'khana', 'nashta', 'breakfast', 'lunch', 'dinner', 'snacks', 'restaurant', 'zomato', 'swiggy', 'biryani', 'pizza', 'dosa', 'chai', 'coffee', 'cafe', 'canteen', 'eatery'],
  'cat-groceries': ['groceries', 'grocery', 'sabzi', 'sabji', 'kirana', 'vegetables', 'supermarket', 'dmart', 'bigbasket', 'blinkit', 'zepto', 'ration', 'mandi', 'fruits', 'milk', 'bread', 'eggs'],
  'cat-transport': ['transport', 'petrol', 'diesel', 'fuel', 'cab', 'taxi', 'ola', 'uber', 'rapido', 'auto', 'rickshaw', 'metro', 'bus', 'train', 'toll', 'parking', 'charging'],
  'cat-housing': ['rent', 'maintenance', 'society', 'flat', 'ghar', 'broker', 'brokerage', 'municipal'],
  'cat-utilities': ['bill', 'bills', 'electricity', 'power', 'water', 'gas cylinder', 'broadband', 'wifi', 'internet', 'dth', 'pipeline'],
  'cat-mobile': ['recharge', 'mobile', 'plan', 'data', 'airtel', 'jio', 'vodafone', 'bsnl', 'sim', 'prepaid', 'postpaid', 'top up'],
  'cat-shopping': ['shirt', 'shoes', 'clothes', 'jeans', 'amazon', 'flipkart', 'myntra', 'ajio', 'shopping', 'decathlon', 'zara'],
  'cat-entertainment': ['movie', 'cinema', 'pvr', 'bookmyshow', 'netflix', 'prime', 'hotstar', 'game', 'steam', 'concert', 'tickets', 'spotify', 'youtube'],
  'cat-drinks': ['beer', 'drinks', 'bar', 'pub', 'wine', 'whisky', 'whiskey', 'daaru', 'liquor', 'smokes'],
  'cat-health': ['doctor', 'hospital', 'medicine', 'pharmacy', 'chemist', 'medical', 'clinic', 'dentist', 'dawai', 'tablets'],
  'cat-travel': ['flight', 'airline', 'indigo', 'hotel', 'booking', 'trip', 'irctc', 'visa', 'airbnb', 'oyo', 'resort', 'makemytrip', 'goibibo'],
  'cat-education': ['school', 'college', 'fees', 'tuition', 'course', 'books', 'udemy', 'exam', 'university', 'classes', 'coaching', 'stationery'],
  'cat-gifts': ['gift', 'birthday', 'anniversary', 'donation', 'donate', 'charity', 'temple', 'flowers', 'cake', 'present', 'wedding'],
  'cat-pets': ['pet', 'pets', 'dog', 'vet', 'veterinary', 'kennel', 'grooming'],
  'cat-other': ['miscellaneous'],
};

/** Words that carry no meaning for a description. */
export const FILLERS: ReadonlySet<string> = new Set([
  'i', 'me', 'my', 'a', 'an', 'the', 'to', 'of', 'for', 'on', 'in', 'at', 'with', 'from', 'and',
  'spent', 'spend', 'paid', 'pay', 'by', 'cost', 'was', 'is', 'add', 'expense', 'entry', 'record',
  'rupees', 'rupee', 'rs', 'inr', 'only', 'total',
  'ka', 'ki', 'ke', 'ko', 'par', 'mein', 'mera', 'meri', 'se', 'hai', 'tha', 'liya', 'kiya', 'hua',
]);

export const ACCOUNT_TYPE_ORDER: readonly AccountType[] = ['cash', 'bank', 'card', 'upi', 'wallet'];

/** A type phrase counts only when the user has exactly one account of that type. */
const ACCOUNT_TYPE_PHRASES: Record<AccountType, readonly string[]> = {
  cash: ['cash', 'hard cash'],
  bank: ['bank', 'account', 'savings', 'debit card'],
  card: ['card', 'credit card', 'credit'],
  upi: ['upi', 'gpay', 'google pay', 'phonepe', 'bhim'],
  wallet: ['wallet', 'amazon pay'],
};

/** Once an account is identified, these words are not part of the description. */
export const GENERIC_ACCOUNT_WORDS: ReadonlySet<string> = new Set([
  'account', 'card', 'credit', 'debit', 'bank', 'savings', 'salary', 'main', 'default', 'upi', 'wallet', 'cash', 'money',
]);

export interface CategoryKeyword {
  categoryId: string;
  phrase: string;
}

/** Keywords for exactly the categories the user has, in their order. The first category to claim a phrase keeps it. */
export function categoryKeywords(categories: readonly Category[]): CategoryKeyword[] {
  const seen = new Set<string>();
  const result: CategoryKeyword[] = [];
  const add = (categoryId: string, phrase: string) => {
    if (!phrase || seen.has(phrase)) return;
    seen.add(phrase);
    result.push({ categoryId, phrase });
  };
  for (const category of categories) {
    for (const keyword of CATEGORY_KEYWORDS[category.id] ?? []) add(category.id, keyword);
    for (const word of category.name.toLowerCase().split(/[^a-z]+/)) {
      if (word.length >= 4) add(category.id, word);
    }
  }
  return result;
}

export function accountTypePhrases(type: AccountType): readonly string[] {
  return ACCOUNT_TYPE_PHRASES[type];
}

/** Words of an account name that identify it: "HDFC Regalia Card" → hdfc, regalia. */
export function distinctiveAccountWords(account: Account): string[] {
  return account.name
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length >= 3 && !GENERIC_ACCOUNT_WORDS.has(word));
}

/** The longest phrase from `phrases` that starts at `position`, or null when none does. */
export function longestPhraseAt(
  words: readonly { value: string }[],
  position: number,
  phrases: Iterable<string>,
): string | null {
  let best: string | null = null;
  for (const phrase of phrases) {
    const parts = phrase.split(' ');
    if (parts.every((part, offset) => words[position + offset]?.value === part)) {
      if (best === null || parts.length > best.split(' ').length) best = phrase;
    }
  }
  return best;
}
