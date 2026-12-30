/**
 * Rotating the listener's TLS. `Bun.serve` reads its certificate, client CA
 * and CRL once, at listen, and `server.reload()` keeps them, so a rotation
 * needs a new listener.
 */
import type { TLSOptions } from "bun";
import { ConfigError } from "../errors";
import { REBIND_LISTENER } from "./listener";
import { checkMtlsTls } from "./tls";

/** An adapter that can replace its listener; @bunnery/common's `BunHttpAdapter` is one. */
export interface RotatableAdapter {
  /** The adapter's seam for {@link rotateListener}. */
  [REBIND_LISTENER]: (tls: TLSOptions | TLSOptions[]) => Promise<void>;
}

/**
 * Starts a second listener on the adapter's address with `tls` (a new
 * certificate, client CA or CRL), then stops the old one gracefully: new
 * connections get the new TLS, requests in progress finish on the old.
 *
 * ```ts
 * const adapter = new BunHttpAdapter(0, { server: { reusePort: true, tls: mtls(current) } });
 * // later:
 * await rotateListener(adapter, mtls(next));
 * ```
 *
 * The adapter must listen with `server: { reusePort: true }`, which lets two
 * listeners share a port on Linux. On macOS and Windows Bun ignores
 * `reusePort`, the second bind fails, and the old listener keeps serving:
 * restart the process to rotate there.
 *
 * @throws ConfigError when the adapter is not listening, does not listen
 *   with `reusePort`, cannot rotate, or for a `tls` `checkMtlsTls()` refuses.
 */
export async function rotateListener(
  adapter: RotatableAdapter,
  tls: TLSOptions | TLSOptions[],
): Promise<void> {
  if (
    typeof adapter !== "object" ||
    adapter === null ||
    typeof adapter[REBIND_LISTENER] !== "function"
  ) {
    throw new ConfigError(
      "rotateListener(): the adapter cannot replace its listener; use @bunnery/common's or @bunnery/nest's BunHttpAdapter",
    );
  }
  checkMtlsTls(tls);
  await adapter[REBIND_LISTENER](tls);
}
