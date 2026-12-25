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
  // "ok": renewed. "failed": the sign-in is over. "stale": the account changed while the renewal
  // was on its way, so its tokens belong to the previous account and must not be applied or retried with.
  let renewing: Promise<"ok" | "failed" | "stale"> | null = null;
  const renew = (): Promise<"ok" | "failed" | "stale"> => {
    if (!renewing) {
      renewing = (async () => {
        const held = deps.refreshToken();
        if (!held) return "failed" as const;
        const tokens = await deps.refresh(held);
        if (!tokens) return "failed" as const;
        if (deps.refreshToken() !== held) return "stale" as const;
        deps.onTokens(tokens);
        return "ok" as const;
      })().finally(() => {
        renewing = null;
      });
    }
    return renewing;
  };
  return async function run<R>(send: () => Promise<R>, refused: (result: R) => boolean): Promise<R> {
    const first = await send();
    if (!refused(first)) return first;
    const renewed = await renew();
    if (renewed === "stale") return first;
    if (renewed === "failed") {
      deps.onSignedOut();
      return first;
    }
    const second = await send();
    if (refused(second)) deps.onSignedOut();
    return second;
  };
}
