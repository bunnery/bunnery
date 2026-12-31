/**
 * Nest's `httpsOptions` (`NestFactory.create(module, adapter, { httpsOptions })`)
 * read as `Bun.serve`'s `tls`. Nest hands the application options to the
 * adapter's `initHttpServer()`; platform-express builds an `https.Server`
 * from them, so this adapter serves TLS from them too, from the fields that
 * mean the same to Bun, and refuses the rest rather than ignore them.
 */
import type { TLSOptions } from "bun";
import { ConfigError } from "@bunnery/common";

/** The `httpsOptions` fields passed on to `Bun.serve`'s `tls` unchanged. */
export const HTTPS_OPTIONS_MAPPED = [
  "key",
  "cert",
  "ca",
  "passphrase",
  "requestCert",
  "rejectUnauthorized",
] as const;

/** The names in {@link HTTPS_OPTIONS_MAPPED}, for a membership test. */
const MAPPED: ReadonlySet<string> = new Set(HTTPS_OPTIONS_MAPPED);

/** A PEM string or bytes, or a list of them: what `Bun.serve` takes for `key`, `cert` and `ca`. */
type Pems = NonNullable<TLSOptions["key"]>;

/** The `tls` option {@link readHttpsOptions} gives `Bun.serve`. */
export interface HttpsTls {
  /** The private key, or keys. */
  key: Pems;
  /** The certificate chain, or chains. */
  cert: Pems;
  /** The trusted certificate authorities, when given. */
  ca?: Pems;
  /** The private key's passphrase, when given. */
  passphrase?: string;
  /** Whether a client must present a certificate, when given. */
  requestCert?: boolean;
  /** Whether an unauthorised client certificate is refused, when given. */
  rejectUnauthorized?: boolean;
}

/** Where a refusal points instead. */
const INSTEAD =
  "pass Bun's own TLS options as new BunHttpAdapter(0, { server: { tls } }) instead";

/** Whether `value` is a PEM string or bytes. */
function isPem(value: unknown): value is string | ArrayBufferView {
  return typeof value === "string" || ArrayBuffer.isView(value);
}

/** Whether `value` is a PEM, or a list of them. */
function isPemOrList(value: unknown): value is Pems {
  return Array.isArray(value)
    ? value.length > 0 && value.every(isPem)
    : isPem(value);
}

/**
 * The `tls` option `Bun.serve` gets for Nest's `httpsOptions`: `undefined`
 * when there are none. Throws a `ConfigError` when they hold a field
 * `Bun.serve` cannot take, a value in a shape it cannot read (a `KeyObject`,
 * `{ pem, passphrase }`), or when the adapter's `server: { tls }` is set
 * too.
 */
export function readHttpsOptions(
  httpsOptions: unknown,
  serverTls: unknown,
): HttpsTls | undefined {
  if (httpsOptions === undefined || httpsOptions === null) {
    return undefined;
  }
  if (typeof httpsOptions !== "object" || Array.isArray(httpsOptions)) {
    throw new ConfigError(
      `httpsOptions: expected an object of TLS options, got ${Array.isArray(httpsOptions) ? "an array" : typeof httpsOptions}; ${INSTEAD}`,
    );
  }
  if (serverTls !== undefined) {
    throw new ConfigError(
      "httpsOptions: TLS is set twice, as NestFactory.create(…, { httpsOptions }) and as the adapter's server: { tls }; give one of them",
    );
  }
  const given = Object.entries(httpsOptions).filter(
    ([, value]) => value !== undefined,
  );
  const unsupported = given
    .map(([name]) => name)
    .filter((name) => !MAPPED.has(name));
  if (unsupported.length > 0) {
    throw new ConfigError(
      `httpsOptions: ${unsupported.join(", ")} cannot be passed to Bun.serve, which takes ${HTTPS_OPTIONS_MAPPED.join(", ")} from httpsOptions; ${INSTEAD}`,
    );
  }
  for (const [name, value] of given) {
    if (
      (name === "key" || name === "cert" || name === "ca") &&
      !isPemOrList(value)
    ) {
      throw new ConfigError(
        `httpsOptions.${name}: Bun.serve takes a PEM string, a Buffer or a list of them, not a KeyObject or { pem, passphrase }; ${INSTEAD}`,
      );
    }
    if (name === "passphrase" && typeof value !== "string") {
      throw new ConfigError(
        `httpsOptions.passphrase: expected a string; ${INSTEAD}`,
      );
    }
    if (
      (name === "requestCert" || name === "rejectUnauthorized") &&
      typeof value !== "boolean"
    ) {
      throw new ConfigError(`httpsOptions.${name}: expected true or false`);
    }
  }
  const key = readPems(Reflect.get(httpsOptions, "key"));
  const cert = readPems(Reflect.get(httpsOptions, "cert"));
  if (key === undefined || cert === undefined) {
    throw new ConfigError(
      `httpsOptions: a server needs both key and cert, and ${key === undefined ? "key" : "cert"} is missing`,
    );
  }
  const tls: HttpsTls = { key, cert };
  const ca = readPems(Reflect.get(httpsOptions, "ca"));
  if (ca !== undefined) tls.ca = ca;
  const passphrase = readString(Reflect.get(httpsOptions, "passphrase"));
  if (passphrase !== undefined) tls.passphrase = passphrase;
  const requestCert = readBoolean(Reflect.get(httpsOptions, "requestCert"));
  if (requestCert !== undefined) tls.requestCert = requestCert;
  const rejectUnauthorized = readBoolean(
    Reflect.get(httpsOptions, "rejectUnauthorized"),
  );
  if (rejectUnauthorized !== undefined) {
    tls.rejectUnauthorized = rejectUnauthorized;
  }
  return tls;
}

/** A checked PEM field: `undefined` when absent. */
function readPems(value: unknown): Pems | undefined {
  return isPemOrList(value) ? value : undefined;
}

/** A checked string field: `undefined` when absent. */
function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** A checked boolean field: `undefined` when absent. */
function readBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}
