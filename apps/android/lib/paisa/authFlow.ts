/** Pure state-transition rules for provider sign-in timing and orphan session cleanup. */

export interface ProviderSessionState {
  providerLoaded: boolean;
  providerSignedIn: boolean;
  hasPaisaSession: boolean;
  signInPending: boolean;
}

/**
 * Only clear a provider session when it is loaded, signed in, unaffiliated with a Paisa session,
 * and no sign-in exchange or guest-book choice is currently in flight.
 */
export function shouldClearProviderSession(state: ProviderSessionState): boolean {
  return state.providerLoaded && state.providerSignedIn && !state.hasPaisaSession && !state.signInPending;
}

export interface AttemptGate {
  begin(): number | null;
  isActive(id: number): boolean;
  finish(id: number): boolean;
  cancel(): void;
  readonly pending: boolean;
}

/** Tracks one active sign-in attempt, preventing double submission and ignoring stale completions. */
export function createAttemptGate(): AttemptGate {
  let activeId: number | null = null;
  let seq = 0;
  return {
    begin() {
      if (activeId !== null) return null;
      seq += 1;
      activeId = seq;
      return activeId;
    },
    isActive(id) {
      return activeId === id;
    },
    finish(id) {
      if (activeId !== id) return false;
      activeId = null;
      return true;
    },
    cancel() {
      activeId = null;
    },
    get pending() {
      return activeId !== null;
    },
  };
}
