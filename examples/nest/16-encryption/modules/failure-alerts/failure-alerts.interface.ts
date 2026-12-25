/** What the failure alerts take and keep. */

/** Where the jobs API is, and how to reach it. */
export interface FailureAlertsOptions {
  /** The live-events socket's address, `ws(s)://…/ws`. */
  url: string;
  /** The jobs API's public key, `bxk1.…`. */
  publicKey: string;
  /** The bearer token its `authorize` checks. */
  token: string;
  /** The queues to watch. */
  queues: readonly string[];
}

/** One failure, as the service recorded it. */
export interface FailureAlert {
  /** The queue. */
  queue: string;
  /** The job's id. */
  jobId: string;
  /** The error's message. */
  message: string;
}
