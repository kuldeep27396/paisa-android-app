export interface Tokens {
  token: string;
  refreshToken: string;
}

export interface AuthRetryDeps {
  /** The refresh token held right now, or null when there is none. */
  refreshToken(): string | null;
  /** Asks the server for new tokens. Resolves null when the server refuses the refresh token; throws when it cannot be reached. */
  refresh(refreshToken: string): Promise<Tokens | null>;
  /** New tokens arrived: keep them. */
  onTokens(tokens: Tokens): void;
  /** The sign-in is over: the refresh was refused, or the request was refused again with fresh tokens. */
  onSignedOut(): void;
}

/**
 * Runs a request and, when the server answers "not signed in", renews the tokens once and sends it one more time.
 *
 * - One retry only. A second refusal signs the person out.
 * - Requests refused at the same moment share one renewal, so a refresh token is never spent twice.
 * - Not being able to reach the server during the renewal is not a sign-out: the error is passed on and the sign-in stays.
 */
export function makeAuthRetry(deps: AuthRetryDeps) {
  let renewing: Promise<boolean> | null = null;
  const renew = (): Promise<boolean> => {
    if (!renewing) {
      renewing = (async () => {
        const held = deps.refreshToken();
        if (!held) return false;
        const tokens = await deps.refresh(held);
        if (!tokens) return false;
        deps.onTokens(tokens);
        return true;
      })().finally(() => {
        renewing = null;
      });
    }
    return renewing;
  };
  return async function run<R>(send: () => Promise<R>, refused: (result: R) => boolean): Promise<R> {
    const first = await send();
    if (!refused(first)) return first;
    if (!(await renew())) {
      deps.onSignedOut();
      return first;
    }
    const second = await send();
    if (refused(second)) deps.onSignedOut();
    return second;
  };
}
