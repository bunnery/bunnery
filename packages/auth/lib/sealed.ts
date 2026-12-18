/**
 * The sign-ins whose body was still encrypted when `authSignInProfiles`'
 * `identify()` read it: an `identify()` that ran ahead of `encryptedRoute()`
 * finds no username, so the limits keyed on one do not count the attempt.
 * `identify()` records the request here, and the mount that hands it to
 * better-auth warns about it, once, through its own logger and `warn`.
 */
import type { BunRequest } from "@bunnery/common";

/** The content type of a request `encryptedRoute()` opens (written by value: @bunnery/encryption is not a dependency). */
const SEALED_TYPE = "application/vnd.bunnery.encrypted";

/** The header of an encrypted message that has no body. */
const SEALED_HEADER = "x-bunnery-encryption";

/** The requests read while sealed. */
const SEALED = new WeakSet<BunRequest>();

/** Whether `request` is an encrypted message that has not been opened. */
export function isSealed(request: Request): boolean {
  const type = request.headers.get("content-type") ?? "";
  return (
    type.split(";")[0]!.trim().toLowerCase() === SEALED_TYPE ||
    request.headers.has(SEALED_HEADER)
  );
}

/** Records that `identify()` read `req` while it was sealed. */
export function markReadSealed(req: BunRequest): void {
  SEALED.add(req);
}

/** Whether `identify()` read `req` while it was sealed. */
export function wasReadSealed(req: BunRequest): boolean {
  return SEALED.has(req);
}
