/** The types both halves share. Types only: nothing here runs. */

/**
 * A value encrypted with a public key: a base64url string that only the
 * server holding the private key can read. `T` is the type of what is
 * inside, a claim by whoever encrypted it, so the server validates the value
 * after decrypting it.
 *
 * A plain `string` is not assignable to it: a request body typed with
 * `Encrypted<string>` does not compile when the plain value is passed by
 * mistake.
 */
export type Encrypted<T = unknown> = string & {
  /** Never present at run time: it only tells an encrypted string from a plain one. */
  readonly "~encrypted": T;
};

/** Where keys come from: one or several in their text form, or a function that loads them. */
export type KeySource =
  | string
  | readonly string[]
  | (() => string | readonly string[] | Promise<string | readonly string[]>);

/** What names the use of a value, on both sides. */
export interface PurposeOptions {
  /**
   * What the value is for, such as `"card"`: 1 to 256 characters. It is
   * sealed into the message, so a value encrypted for one purpose is refused
   * when it is decrypted for another.
   */
  purpose: string;
}
