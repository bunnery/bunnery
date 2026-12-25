/** What the proxied gateway records of its clients. */

/** What `client.ping()` did, with data and without. */
export interface PingOutcome {
  /** The error `client.ping("…")` threw, by name; `"none"` when it sent. */
  withData: string;
  /** The same for `client.ping()`. */
  without: string;
}

/** The options of the proxied app. */
export interface ProxiedAppOptions {
  /** The private keys, as `EncryptionModule.forRoot({ keys })` takes them. */
  keys: string;
  /** The path prefix the proxy removes, given to `socketPath`; none leaves `socketPath` unset. */
  prefix?: string;
}
