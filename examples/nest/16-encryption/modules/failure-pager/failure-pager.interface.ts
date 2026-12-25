/** What the failure pager takes and keeps. */

/** Where the jobs API is, and how to reach it: what a `ConfigService` would hold. */
export interface FailurePagerConfig {
  /** The live-events socket's address, `ws(s)://…/ws`. */
  url: string;
  /** The jobs API's public key, `bxk1.…`. */
  publicKey: string;
  /** The bearer token its `authorize` checks. */
  token: string;
}

/** One page sent, as the pager recorded it. */
export interface Page {
  /** The job's id. */
  jobId: string;
  /** The error's message. */
  message: string;
}
