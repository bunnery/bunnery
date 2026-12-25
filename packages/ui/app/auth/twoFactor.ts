/** What the two-factor pages share: the ways to confirm, and the key of an authenticator address. */

/** A way to confirm. */
export type TwoFactorMethod = "totp" | "otp" | "backup";

/** The digits of an authenticator's or a sent code. */
export const CODE_LENGTH = 6;

/**
 * The ways to offer, in order: those better-auth named for the sign-in
 * (`methods`, comma-separated; all the app has when absent), then a backup
 * code when the app keeps them.
 */
export function methodsFor(
  twoFactor: { readonly otp: boolean; readonly backupCodes: boolean },
  named: string | null,
): TwoFactorMethod[] {
  const given = named === null ? null : new Set(named.split(","));
  const methods: TwoFactorMethod[] = [];
  if (given === null || given.has("totp")) methods.push("totp");
  if (twoFactor.otp && (given === null || given.has("otp"))) {
    methods.push("otp");
  }
  if (twoFactor.backupCodes) methods.push("backup");
  return methods.length === 0 ? ["totp"] : methods;
}

/** The key in an `otpauth://` address, grouped in fours for typing by hand; `null` without one. */
export function groupedSecret(uri: string): string | null {
  let secret: string | null;
  try {
    secret = new URL(uri).searchParams.get("secret");
  } catch {
    return null;
  }
  if (secret === null || secret === "") return null;
  return secret.replaceAll(/(.{4})(?=.)/g, "$1 ");
}
