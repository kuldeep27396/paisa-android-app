export type DriveProblem = 'cancelled' | 'signed-out' | 'offline' | 'storage-full' | 'no-backup' | 'failed';

const MESSAGES: Record<DriveProblem, string> = {
  cancelled: 'Sign-in was cancelled. Nothing was changed.',
  'signed-out': 'Google needs you to sign in again before Paisa can back up.',
  offline: 'Google Drive could not be reached. Check your internet and try again.',
  'storage-full': 'Your Google Drive is full, so the backup could not be saved.',
  'no-backup': 'No Paisa backup was found in this Google Drive.',
  failed: 'Google Drive did not accept that. Nothing was changed.',
};

export class DriveError extends Error {
  constructor(public readonly problem: DriveProblem) {
    super(MESSAGES[problem]);
    this.name = 'DriveError';
  }
}
export const driveMessage = (problem: DriveProblem): string => MESSAGES[problem];

/** The part of `fetch` this code uses, so tests can stand in for Google. */
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export async function send(fetcher: Fetch, url: string, init?: Parameters<Fetch>[1]) {
  try {
    return await fetcher(url, init);
  } catch {
    throw new DriveError('offline');
  }
}
