import type { BunPasswordAlgorithm } from "@bunnery/auth/password";
import { bunPassword } from "@bunnery/auth/password";

/**
 * The cheapest argon2id `Bun.password` takes: for the tests only, where each
 * sign-in hashes a password and the default costs (64 MiB, two passes) make
 * a test of the sign-in limit take seconds on a busy machine.
 */
const FOR_TESTS: BunPasswordAlgorithm = {
  algorithm: "argon2id",
  memoryCost: 1024,
  timeCost: 1,
};

/** The algorithm new hashes use; unset, `Bun.password`'s default (argon2id). */
let algorithm: BunPasswordAlgorithm | undefined;

/**
 * Hashes the passwords of every app made after it at the lowest cost. Called
 * by `test/setup.ts` only: never call it in the app, where a cheap hash is a
 * weak one. A hash records its own costs, so a password is still checked
 * against the costs it was hashed with.
 */
export function hashPasswordsForTests(): void {
  algorithm = FOR_TESTS;
}

/** better-auth's password hooks on `Bun.password`, at the default costs unless {@link hashPasswordsForTests} ran. */
export function passwordHashing() {
  return bunPassword(algorithm === undefined ? {} : { algorithm });
}
