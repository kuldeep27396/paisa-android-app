import { describe, expect, test } from 'bun:test';

import { createAttemptGate, shouldClearProviderSession } from '../authFlow';

describe('shouldClearProviderSession', () => {
  test('keeps provider session active during a slow 3s exchange and 10s guest-book choice', () => {
    // At t=0, t=3000ms (exchange), t=10000ms (guest-book choice): signInPending stays true.
    expect(shouldClearProviderSession({
      providerLoaded: true,
      providerSignedIn: true,
      hasPaisaSession: false,
      signInPending: true,
    })).toBe(false);
  });

  test('clears unaffiliated provider session once sign-in is not pending', () => {
    expect(shouldClearProviderSession({
      providerLoaded: true,
      providerSignedIn: true,
      hasPaisaSession: false,
      signInPending: false,
    })).toBe(true);
  });

  test('does not clear while provider is loading, signed out, or paired with a Paisa session', () => {
    expect(shouldClearProviderSession({ providerLoaded: false, providerSignedIn: true, hasPaisaSession: false, signInPending: false })).toBe(false);
    expect(shouldClearProviderSession({ providerLoaded: true, providerSignedIn: false, hasPaisaSession: false, signInPending: false })).toBe(false);
    expect(shouldClearProviderSession({ providerLoaded: true, providerSignedIn: true, hasPaisaSession: true, signInPending: false })).toBe(false);
  });
});

describe('createAttemptGate', () => {
  test('prevents double submission and ignores late completions after cancel', () => {
    const gate = createAttemptGate();
    const first = gate.begin();
    expect(first).not.toBeNull();
    expect(gate.pending).toBe(true);
    // Double-tap blocked while active.
    expect(gate.begin()).toBeNull();

    gate.cancel();
    expect(gate.pending).toBe(false);
    expect(gate.isActive(first!)).toBe(false);
    expect(gate.finish(first!)).toBe(false);

    const second = gate.begin();
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(gate.finish(first!)).toBe(false);
    expect(gate.isActive(second!)).toBe(true);
    expect(gate.finish(second!)).toBe(true);
    expect(gate.pending).toBe(false);
  });
});
