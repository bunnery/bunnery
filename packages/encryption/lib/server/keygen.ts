/** Makes key pairs. */
import { randomBytes } from "node:crypto";
import { concat } from "../bytes";
import { formatKey, isKeyId, PRIVATE_PREFIX, PUBLIC_PREFIX } from "../keys";
import { recipientKey } from "./hpke";

/** A key pair in its text form. */
export interface EncryptionKeys {
  /** The id both halves carry, which every message names in clear. */
  readonly id: string;
  /** `bxk1.…`: for the server's secret store, and nowhere else. */
  readonly privateKey: string;
  /** `bxp1.…`: for the frontend. Not a secret. */
  readonly publicKey: string;
}

/**
 * Makes a key pair.
 *
 * @param options What to name it.
 * @param options.id 1 to 32 letters, digits, `_` or `-`. Default: today's
 *   date and four random characters, `"20261217-1f3a"`.
 * @throws {TypeError} for an `id` of another shape.
 */
export function generateEncryptionKeys(
  options: {
    /** The pair's id. Default: today's date and four random characters. */
    id?: string;
  } = {},
): EncryptionKeys {
  const id =
    options.id ??
    `${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${randomBytes(2).toString("hex")}`;
  if (!isKeyId(id))
    throw new TypeError('A key id is 1 to 32 letters, digits, "_" or "-"');
  const secret = randomBytes(32);
  const { hybrid, classic } = recipientKey(secret);
  return {
    id,
    privateKey: formatKey(PRIVATE_PREFIX, id, secret),
    publicKey: formatKey(
      PUBLIC_PREFIX,
      id,
      concat(hybrid.publicKey, classic.publicKey),
    ),
  };
}
