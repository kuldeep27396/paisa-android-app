import type { CardBillReview } from './cards/bill';
import type { CardOffer } from './cards/catalog';
import type { SyncBook } from './sync/sync';
import type {
  Account, Budget, Category, ExpenseWithShares, Group, Income, Person, Recurring, Settlement,
} from './domain/types';

export type Language = 'en' | 'hi';
export type ThemeChoice = 'system' | 'light' | 'dark';

export interface AppSettings {
  onboardingDone: boolean;
  meId: string | null;
  currencyCode: string;
  defaultGroupId: string | null;
  theme: ThemeChoice;
  /** Ask for the fingerprint or screen lock when the app opens. */
  appLock: boolean;
  /** Download the AI model on Wi-Fi only. */
  wifiOnly: boolean;
  /** Set when the person deletes the on-device AI model so it is not downloaded again automatically. */
  aiModelDisabled?: boolean;
  /** When a backup file was last saved from this phone. */
  lastBackupAt: string | null;
  /** The backup reminder stays quiet until this date. */
  backupSnoozedUntil: string | null;
  language: Language;
  /** Phone reminders about money friends still owe me. */
  remindOwed: boolean;
  /** A phone note at 9 am when a new reporting month starts, with last month's spending. */
  monthSummary: boolean;
  /** The credit cards I say I have, as ids from the card list. Names only: never a card number. Missing until first chosen. */
  cardIds?: string[];
  /** Cards the person typed in themselves, and their own figures for listed cards (same id). Name and rates only. */
  ownCards?: CardOffer[];
  /** Ids of own cards already offered to the shared card list, so an edit does not offer them again. */
  cardSuggestionsSent?: string[];
  /** Accounts this person has blocked on this phone, so their screen can offer to unblock. The server enforces the block. */
  blockedUserIds?: string[];
  /** Opt-in private sync of confirmed structured card bill summaries. Off by default. */
  cardBillSyncEnabled?: boolean;
  /** Day the month starts on (salary day). Missing or 1 is the calendar month. Stays on this phone. */
  monthStartDay?: number;
}

export interface Membership {
  groupId: string;
  personId: string;
  joinedAt: string;
}

/** Everything the app knows. It lives on the phone only and is saved as one document. */
export interface Db {
  version: 1;
  /** Whose book this is: an account id, or "guest". Missing in books saved before accounts were kept apart. */
  ownerId?: string;
  people: Person[];
  accounts: Account[];
  categories: Category[];
  groups: Group[];
  members: Membership[];
  expenses: ExpenseWithShares[];
  settlements: Settlement[];
  budgets: Budget[];
  recurring: Recurring[];
  incomes: Income[];
  /** Confirmed local credit card bill summaries; excluded from file/Drive/Blob backups by default. */
  cardBillReviews?: CardBillReview[];
  settings: AppSettings;
  /** What the server already has. Missing until something is first sent. */
  sync?: SyncBook;
}

export function emptyDb(ownerId?: string): Db {
  return {
    version: 1,
    ownerId,
    people: [], accounts: [], categories: [], groups: [], members: [], expenses: [], settlements: [], budgets: [], recurring: [], incomes: [],
    settings: { onboardingDone: false, meId: null, currencyCode: 'INR', defaultGroupId: null, theme: 'system', appLock: false, wifiOnly: true, lastBackupAt: null, backupSnoozedUntil: null, language: 'en', remindOwed: false, monthSummary: false },
  };
}
