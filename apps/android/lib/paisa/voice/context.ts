import type { Account, Category, Person } from '@/lib/paisa/domain/types';

/** Everything the rules need to turn a sentence into a draft. */
export interface VoiceContext {
  today: string;
  meId: string;
  groupId: string | null;
  accounts: Account[];
  categories: Category[];
  members: Person[];
}
