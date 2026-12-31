/**
 * A served config's `encryption` and its check, apart from the encryptor
 * (`servedEncryptor.ts`): a config parser, which a mount and an embed reach
 * too, imports this alone, so `@bunnery/encryption`'s chunk is never in
 * their graph. Nothing runs at load.
 */

/** A served config's `encryption`: the decryptor's public key, and its audience when it checks one. */
export interface ServedEncryption {
  /** The public key (`bxp1.…`) of the decryptor the API opens requests with. */
  publicKeys: string;
  /** The name that decryptor checks, when it checks one. */
  audience?: string;
}

/**
 * Whether `value` is a served config's `encryption`: `null`, or
 * `{ publicKeys, audience? }`, each a non-empty string.
 */
export function isServedEncryptionOrNull(
  value: unknown,
): value is ServedEncryption | null {
  if (value === null) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const publicKeys = "publicKeys" in value ? value.publicKeys : undefined;
  const audience = "audience" in value ? value.audience : undefined;
  return (
    typeof publicKeys === "string" &&
    publicKeys !== "" &&
    (audience === undefined ||
      (typeof audience === "string" && audience !== ""))
  );
}
