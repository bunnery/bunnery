/**
 * The checks the executor servers share: the mount path, the port and the
 * certificate. Internal to `./remote/serve`.
 */

import type { ServeHttpTlsOptions } from "./index";
import process from "node:process";
import { ConfigError } from "../../shared/errors";

/** The paths answered at the root whatever the mount: the platform's probes. */
export const ROOT_PROBES: ReadonlySet<string> = new Set([
  "/healthz",
  "/readyz",
]);

/** A mount path, checked and without a trailing slash (`""` for the root). */
export function mountOf(path: string | undefined, fn: string): string {
  if (path === undefined) {
    return "";
  }
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    /[?#\s]/.test(path)
  ) {
    throw new ConfigError(
      `${fn}: path must be a path starting with "/", e.g. "/bun-jobs", not ${JSON.stringify(path)}`,
    );
  }
  return path.replace(/\/+$/, "");
}

/** The port to listen on: the option, else `PORT`, else `fallback`. */
export function portOf(
  port: number | undefined,
  fn: string,
  fallback: number,
): number {
  const value =
    port ??
    (process.env.PORT === undefined || process.env.PORT === ""
      ? fallback
      : Number(process.env.PORT));
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 65_535
  ) {
    throw new ConfigError(
      `${fn}: port must be a whole number from 0 to 65535${port === undefined ? " (read from the PORT environment variable)" : ""}, not ${JSON.stringify(port ?? process.env.PORT)}`,
    );
  }
  return value;
}

/** Checks `tls`, or a `ConfigError` naming what is wrong. */
export function tlsOf(
  tls: ServeHttpTlsOptions | undefined,
  fn: string,
): ServeHttpTlsOptions | undefined {
  if (tls === undefined) {
    return undefined;
  }
  const value = tls;
  if (
    value === null ||
    typeof value !== "object" ||
    !material(value.cert) ||
    !material(value.key)
  ) {
    throw new ConfigError(
      `${fn}: tls must be { cert, key, ca?, passphrase? }, with cert and key as PEM strings or files`,
    );
  }
  const { ca, passphrase } = value;
  if (
    ca !== undefined &&
    !(typeof ca === "string" && ca.length > 0) &&
    !(
      Array.isArray(ca) &&
      ca.length > 0 &&
      ca.every((entry) => typeof entry === "string" && entry.length > 0)
    )
  ) {
    throw new ConfigError(
      `${fn}: tls.ca must be a PEM string or a list of them: the CA that signs the workers' client certificates`,
    );
  }
  if (passphrase !== undefined && typeof passphrase !== "string") {
    throw new ConfigError(`${fn}: tls.passphrase must be a string`);
  }
  return value;
}

/** Whether a certificate or key is given: a non-empty PEM string, or a file. */
function material<TEntry>(entry: TEntry): boolean {
  return (
    (typeof entry === "string" && entry.length > 0) || entry instanceof Blob
  );
}
