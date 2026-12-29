/** A cache of one source's OAuth access token, shared by the Google and Azure token helpers. */

/** An access token and when it stops being valid. */
export interface AccessToken {
  /** The bearer token. */
  readonly token: string;
  /** When it expires, epoch ms. */
  readonly expiresAt: number;
}

/** Tokens are refreshed this long before they expire, as the clouds' own libraries do. */
export const TOKEN_REFRESH_BEFORE_MS = 5 * 60_000;

/** One source's token, refreshed before it expires; concurrent callers share one fetch. */
export class TokenCache {
  /** The token last fetched. */
  #value: AccessToken | undefined;
  /** The fetch in flight, which concurrent callers share. */
  #pending: Promise<AccessToken> | undefined;
  /** Fetches a token afresh. */
  readonly #load: () => Promise<AccessToken>;

  /** @param load Fetches a fresh token from the source. */
  constructor(load: () => Promise<AccessToken>) {
    this.#load = load;
  }

  /** The cached token while it has more than five minutes left, else a fresh one. */
  async get(now: number): Promise<string> {
    const value = this.#value;
    if (
      value !== undefined &&
      value.expiresAt - TOKEN_REFRESH_BEFORE_MS > now
    ) {
      return value.token;
    }
    this.#pending ??= this.#load().then(
      (fresh) => {
        this.#value = fresh;
        this.#pending = undefined;
        return fresh;
      },
      (error: unknown) => {
        this.#pending = undefined;
        throw error;
      },
    );
    return (await this.#pending).token;
  }
}
