/** What the encrypted jobs API app is built from. */

/** The private keys, as `EncryptionModule.forRoot({ keys })` takes them. */
export interface EncryptedJobsOptions {
  /** The private keys of this server. */
  keys: string;
}
