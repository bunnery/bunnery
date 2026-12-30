/**
 * The listener's half: `Bun.serve` `tls` options that require and verify a
 * client certificate, refusing the combinations that verify nothing.
 */
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import type { TLSOptions } from "bun";
import { ConfigError } from "../errors";
import { resolveLogger } from "../logging";
import type { LoggerLike } from "../logging";
import { pemCertificates, thumbprintOf } from "./thumbprint";

/** PEM text in any form `Bun.serve`'s `tls` takes: a string, bytes, a `Bun.file()`, or a list of them. */
export type PemInput =
  string | Uint8Array | Bun.BunFile | (string | Uint8Array | Bun.BunFile)[];

/** Options of {@link mtls}. */
export interface MtlsOptions {
  /** The server's certificate, PEM: the leaf **and its intermediates** (the full chain). */
  readonly cert: PemInput;
  /** The server's private key, PEM. */
  readonly key: PemInput;
  /** The passphrase of an encrypted `key`. */
  readonly passphrase?: string;
  /**
   * The CA certificate (or certificates) every client certificate must chain
   * to. Required: without it Bun would check clients against the public
   * roots, so a certificate from any public CA would pass.
   */
  readonly clientCa: PemInput;
  /** A certificate revocation list for client certificates, PEM. Fixed when the listener starts. */
  readonly crl?: PemInput;
  /** The server name the certificate is for, as Bun's `serverName`. */
  readonly serverName?: string;
  /**
   * Where the setup warnings go (a server certificate with no intermediate,
   * a certificate expiring within 30 days). Any `LoggerLike`; default the
   * console.
   */
  readonly logger?: LoggerLike;
}

/** The `tls` object {@link mtls} returns, for `Bun.serve` or the adapter's `server.tls`. */
export interface MtlsTls {
  /** The server's certificate chain. */
  readonly cert: PemInput;
  /** The server's private key. */
  readonly key: PemInput;
  /** The passphrase of an encrypted key, when given. */
  readonly passphrase?: string;
  /** The client CA, as Bun's `ca`. */
  readonly ca: PemInput;
  /** Always `true`: the handshake asks for a certificate. */
  readonly requestCert: true;
  /** Always `true`: a client without a valid certificate is refused at the handshake. */
  readonly rejectUnauthorized: true;
  /** The client CRL, when given. Bun reads it though its types do not declare it. */
  readonly crl?: PemInput;
  /** The server name, when given. */
  readonly serverName?: string;
}

/** How long before expiry {@link mtls} warns. */
const EXPIRY_WARNING_MS = 30 * 86_400_000;

/** Whether `value` is a `Bun.file()`. */
function isBunFile(value: unknown): value is Bun.BunFile {
  return (
    typeof value === "object" &&
    value !== null &&
    !(value instanceof Uint8Array) &&
    "name" in value &&
    typeof value.name === "string" &&
    "text" in value &&
    typeof value.text === "function"
  );
}

/** Whether `value` is one PEM part: a string, bytes or a `Bun.file()`. */
function isPemPart(value: unknown): value is string | Uint8Array | Bun.BunFile {
  return (
    typeof value === "string" || value instanceof Uint8Array || isBunFile(value)
  );
}

/** Whether `value` is a non-empty {@link PemInput}. */
function isPemInput(value: unknown): value is PemInput {
  if (typeof value === "string") return value.trim() !== "";
  if (value instanceof Uint8Array) return value.length > 0;
  if (isBunFile(value)) return true;
  return Array.isArray(value) && value.length > 0 && value.every(isPemPart);
}

/**
 * The PEM text of `input`, read synchronously (a `Bun.file()` from disk), or
 * `undefined` when it cannot be read.
 */
export function pemText(input: PemInput): string | undefined {
  try {
    if (typeof input === "string") return input;
    if (input instanceof Uint8Array) return new TextDecoder().decode(input);
    if (isBunFile(input)) return readFileSync(input.name!, "utf8");
    if (Array.isArray(input)) {
      const parts = input.map((item) => pemText(item));
      return parts.includes(undefined) ? undefined : parts.join("\n");
    }
  } catch {
    // An unreadable file is Bun.serve's to report.
  }
  return undefined;
}

/** One PEM CRL block: `-----BEGIN X509 CRL-----` to its end line. */
const PEM_CRL = /-----BEGIN X509 CRL-----[\s\S]*?-----END X509 CRL-----/g;

/**
 * The CRLs in `pem`, one string each, as `Bun.serve` and `node:https` need
 * them: given one string holding several, OpenSSL reads only the first, and
 * every client of the other CAs is refused for having no CRL. Each block ends
 * in a newline, as a PEM file does; text with no PEM CRL block is passed as
 * it is, for OpenSSL to refuse.
 */
export function crlList(pem: string): string[] {
  const blocks = pem.match(PEM_CRL);
  return blocks === null ? [pem] : blocks.map((block) => `${block}\n`);
}

/**
 * `crl` with each CRL in a string of its own. An input that cannot be read
 * is passed as it is, for `Bun.serve` to report.
 */
function crlInput(crl: PemInput): PemInput {
  const text = pemText(crl);
  return text === undefined ? crl : crlList(text);
}

/** One certificate's identity and expiry, from {@link certificateExpiry}. */
export interface CertificateExpiry {
  /** The subject, as `X509Certificate.subject` prints it. */
  readonly subject: string;
  /** The SHA-256 thumbprint, 43 base64url characters. */
  readonly thumbprint: string;
  /** The end of its validity. */
  readonly validTo: Date;
  /** Whole days until then, negative once expired. */
  readonly daysLeft: number;
}

/**
 * Each certificate in `pem` with its expiry, soonest first: for a health
 * check or an alert before a certificate (the server's chain, a client CA)
 * runs out.
 *
 * @param pem PEM text, bytes, a `Bun.file()`, or a list of them.
 * @param now The time to count from; default now.
 */
export function certificateExpiry(
  pem: PemInput,
  now: Date = new Date(),
): CertificateExpiry[] {
  const text = pemText(pem);
  if (text === undefined) {
    throw new TypeError("certificateExpiry(): the PEM input could not be read");
  }
  return pemCertificates(text)
    .map((der) => {
      const certificate = new X509Certificate(der);
      const validTo = new Date(certificate.validTo);
      return {
        subject: certificate.subject,
        thumbprint: thumbprintOf(certificate),
        validTo,
        daysLeft: Math.floor((validTo.getTime() - now.getTime()) / 86_400_000),
      };
    })
    .sort((a, b) => a.validTo.getTime() - b.validTo.getTime());
}

/** Whether `tls` is a list of per-`serverName` entries. */
function isTlsList(
  tls: TLSOptions | readonly TLSOptions[] | null | undefined,
): tls is readonly TLSOptions[] {
  return Array.isArray(tls);
}

/**
 * Throws a {@link ConfigError} when `tls` claims client certificates
 * (`requestCert: true`) but would not verify them:
 *
 * - `rejectUnauthorized: false`, which admits a client with no certificate,
 *   or one from any CA, and tells the handler nothing;
 * - no `ca`, which checks clients against the public roots;
 * - an array of per-`serverName` entries asking for client certificates:
 *   Bun skips a per-name `requestCert` when the client sends no SNI, so put
 *   mTLS on the whole listener.
 *
 * A `tls` that does not ask for client certificates passes.
 */
export function checkMtlsTls(
  tls: TLSOptions | readonly TLSOptions[] | null | undefined,
): void {
  if (isTlsList(tls)) {
    if (tls.some((entry) => entry.requestCert === true)) {
      throw new ConfigError(
        "mtls: a per-serverName tls array cannot require client certificates: Bun skips a per-name requestCert when the client sends no SNI, so the protected host stays reachable without a certificate. Require client certificates on the whole listener instead.",
      );
    }
    return;
  }
  if (typeof tls !== "object" || tls === null) return;
  const options = tls;
  if (options.requestCert !== true) return;
  if (options.rejectUnauthorized === false) {
    throw new ConfigError(
      'mtls: requestCert: true with rejectUnauthorized: false verifies nothing: a client with no certificate, or one from any CA, is admitted, and the handler cannot tell. Remove rejectUnauthorized, or use serveMtls() with mode "request" to let routes decide.',
    );
  }
  if (!isPemInput(options.ca)) {
    throw new ConfigError(
      "mtls: requestCert: true needs ca, the CA client certificates must chain to; without it any certificate from a public CA would pass.",
    );
  }
}

/** Warns, through `logger`, about what `options` will serve. */
function warnAbout(
  options: MtlsOptions,
  logger: ReturnType<typeof resolveLogger>,
): void {
  const now = Date.now();
  const caText = pemText(options.clientCa);
  const clientCas =
    caText === undefined
      ? []
      : pemCertificates(caText).map((der) => new X509Certificate(der));
  const cert = pemText(options.cert);
  if (cert !== undefined) {
    const chain = pemCertificates(cert).map((der) => new X509Certificate(der));
    const leaf = chain[0];
    if (
      chain.length === 1 &&
      leaf !== undefined &&
      leaf.issuer !== leaf.subject &&
      !clientCas.some((issuer) => leaf.checkIssued(issuer))
    ) {
      logger.warn(
        'mtls: the server certificate has no intermediate certificate beside it. Browsers often cope, but curl and server-to-server clients fail with "unable to verify the first certificate". Serve the full chain: the leaf, then its intermediates.',
        { subject: leaf.subject, issuer: leaf.issuer },
      );
    }
    for (const certificate of chain) {
      const until = Date.parse(certificate.validTo);
      if (until - now < EXPIRY_WARNING_MS) {
        logger.warn(
          until < now
            ? "mtls: a server certificate has expired"
            : "mtls: a server certificate expires within 30 days",
          { subject: certificate.subject, validTo: certificate.validTo },
        );
      }
    }
  }
  for (const certificate of clientCas) {
    const until = Date.parse(certificate.validTo);
    if (until - now < EXPIRY_WARNING_MS) {
      logger.warn(
        until < now
          ? "mtls: a client CA certificate has expired"
          : "mtls: a client CA certificate expires within 30 days",
        { subject: certificate.subject, validTo: certificate.validTo },
      );
    }
  }
}

/**
 * `Bun.serve` `tls` options that require a client certificate and verify it
 * at the handshake, for the adapter's `server.tls` option or `Bun.serve`:
 *
 * ```ts
 * const adapter = new BunHttpAdapter(0, {
 *   server: { tls: mtls({ cert: Bun.file("server-fullchain.pem"), key: Bun.file("server.key"), clientCa: Bun.file("clients-ca.pem") }) },
 * });
 * ```
 *
 * It returns `{ cert, key, ca: clientCa, requestCert: true,
 * rejectUnauthorized: true, crl? }`. A client with no certificate, one from
 * another CA, one without `clientAuth` or one the CRL revokes is refused
 * before any handler runs; a request over such a listener reads
 * `clientCertificate(req)` as `{ source: "listener", thumbprint: undefined }`,
 * since `Bun.serve` does not say which certificate it was.
 *
 * It warns once, at setup, when the server certificate has no intermediate
 * beside it, and when the server certificate or a client CA expires within
 * 30 days. `Bun.serve` reads TLS once, at listen: a new certificate, CA or
 * CRL needs a new listener (`rotateListener()`), not `server.reload()`.
 *
 * @throws ConfigError without `clientCa`, `cert` or `key`, or for anything
 *   {@link checkMtlsTls} refuses.
 */
export function mtls(options: MtlsOptions): MtlsTls {
  if (
    typeof options !== "object" ||
    options === null ||
    Array.isArray(options)
  ) {
    throw new ConfigError(
      "mtls(): expected an options object with cert, key and clientCa (a per-serverName array cannot require client certificates)",
    );
  }
  if (
    ("rejectUnauthorized" in options && options.rejectUnauthorized === false) ||
    ("requestCert" in options && options.requestCert === false)
  ) {
    throw new ConfigError(
      'mtls(): it always requires and verifies the client certificate; rejectUnauthorized: false and requestCert: false would verify nothing. Use serveMtls() with mode "request" to let routes decide.',
    );
  }
  if ("ca" in options && options.ca !== undefined) {
    throw new ConfigError(
      "mtls(): name the client CA clientCa, not ca, so it is not mistaken for the server's own chain",
    );
  }
  if (!isPemInput(options.clientCa)) {
    throw new ConfigError(
      "mtls(): clientCa is required: the CA client certificates must chain to. Without it Bun checks clients against the public roots.",
    );
  }
  if (!isPemInput(options.cert) || !isPemInput(options.key)) {
    throw new ConfigError(
      "mtls(): cert and key are required (PEM text, bytes or Bun.file())",
    );
  }
  const tls: MtlsTls = {
    cert: options.cert,
    key: options.key,
    ca: options.clientCa,
    requestCert: true,
    rejectUnauthorized: true,
    ...(options.passphrase === undefined
      ? {}
      : { passphrase: options.passphrase }),
    ...(options.crl === undefined ? {} : { crl: crlInput(options.crl) }),
    ...(options.serverName === undefined
      ? {}
      : { serverName: options.serverName }),
  };
  checkMtlsTls(tls);
  warnAbout(options, resolveLogger(options.logger));
  return tls;
}
