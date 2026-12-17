/**
 * A platform without ML-KEM, as Safari is today, for the examples that show
 * both kinds of message. Bun and Chrome have it, so an example takes it away
 * for a moment.
 */

/** Runs `body` as in a browser without ML-KEM: what it encrypts uses X25519 alone. */
export async function withoutMlKem<T>(body: () => Promise<T>): Promise<T> {
  Object.defineProperty(crypto.subtle, "encapsulateBits", {
    value: undefined,
    configurable: true,
  });
  try {
    return await body();
  } finally {
    Reflect.deleteProperty(crypto.subtle, "encapsulateBits");
  }
}
