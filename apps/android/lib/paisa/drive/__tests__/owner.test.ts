import { describe, expect, test } from 'bun:test';

import { emptyDb } from '../../db';
import * as svc from '../../services';
import {
  canAutoBackupDrive,
  driveKeysForOwner,
  driveStateForOwner,
  isDriveAttemptCurrent,
  isLegacyDriveState,
  type OwnedDriveMeta,
} from '../owner';

describe('owner-scoped Drive backup isolation', () => {
  test('uses distinct keys per owner and hides A metadata from B', () => {
    const aKeys = driveKeysForOwner('user-a');
    const bKeys = driveKeysForOwner('user-b');
    expect(aKeys.stateKey).not.toBe(bKeys.stateKey);
    expect(aKeys.signInKey).not.toBe(bKeys.signInKey);
    expect(aKeys.passphraseKey).not.toBe(bKeys.passphraseKey);

    const aState: OwnedDriveMeta = { ownerId: 'user-a', email: 'a@example.com', deciding: false };
    expect(driveStateForOwner(aState, 'user-a')?.email).toBe('a@example.com');
    expect(driveStateForOwner(aState, 'user-b')).toBeNull();
  });

  test('pauses legacy unbound state and requires explicit owner match', () => {
    const legacy: OwnedDriveMeta = { ownerId: null, email: 'old@example.com', deciding: false };
    expect(isLegacyDriveState(legacy)).toBe(true);
    expect(driveStateForOwner(legacy, 'user-b')).toBeNull();

    let db = svc.completeOnboarding(emptyDb('user-b'), 'Bala');
    // Onboarding alone has no valuable records (budgets/expenses/income/people/groups).
    const bState: OwnedDriveMeta = { ownerId: 'user-b', email: 'b@example.com', deciding: false };
    expect(canAutoBackupDrive(bState, 'user-b', db, true, false)).toBe(false);

    // Budget counts as a record even when expenses.length === 0.
    const cat = svc.categories(db)[0];
    if (cat) db = { ...db, budgets: [{ id: 'b1', categoryId: cat.id, amountPaise: 10000, createdAt: '2026-12-20', updatedAt: '2026-12-20' }] };
    expect(canAutoBackupDrive(bState, 'user-b', db, true, false)).toBe(true);
    expect(canAutoBackupDrive(legacy, 'user-b', db, true, false)).toBe(false);
    expect(canAutoBackupDrive(bState, 'user-a', db, true, false)).toBe(false);
    expect(canAutoBackupDrive(bState, 'user-b', db, false, false)).toBe(false);
    expect(canAutoBackupDrive(bState, 'user-b', db, true, true)).toBe(false);
  });

  test('rejects stale async Drive results after owner switch or sample mode', () => {
    expect(isDriveAttemptCurrent('user-a', 1, 'user-a', 1, false)).toBe(true);
    expect(isDriveAttemptCurrent('user-a', 1, 'user-b', 1, false)).toBe(false);
    expect(isDriveAttemptCurrent('user-a', 1, 'user-a', 2, false)).toBe(false);
    expect(isDriveAttemptCurrent('user-a', 1, 'user-a', 1, true)).toBe(false);
  });
});
