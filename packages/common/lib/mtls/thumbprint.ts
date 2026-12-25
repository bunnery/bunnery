/**
 * Certificate thumbprints in one form: the SHA-256 of the certificate's DER,
 * as unpadded base64url (43 characters), the value RFC 8705 puts in a token's
 * `cnf["x5t#S256"]`. Proxies forward the same digest as hex, colon-hex,
 * base64 or base64url; {@link normalizeThumbprint} reads each of them.
 */
import { createHash, X509Certificate } from "node:crypto";
import { Buffer } from "node:buffer";

/** A thumbprint in the one form: 43 base64url characters. */
const THUMBPRINT = /^[\w-]{43}$/;

/** 64 hex digits, optionally in colon-separated pairs. */
const HEX = /^[\da-f]{64}$/i;
const COLON_HEX = /^[\da-f]{2}(?::[\da-f]{2}){31}$/i;

/** 43 base64 or base64url characters, or 44 with one `=` of padding. */
const BASE64 = /^[\w+/-]{43}=?$/;

/** The prefixes a thumbprint may carry, lower-cased. */
const PREFIXES = ["x5t#s256:", "sha256:", "sha-256:"] as const;

/**
 * Whether `value` is a thumbprint in the one form (43 base64url characters,
 * as {@link normalizeThumbprint} returns).
 */
export function isThumbprint(value: unknown): value is string {
  return typeof value === "string" && THUMBPRINT.test(value);
}

/**
 * A SHA-256 certificate thumbprint in the one form: 43 base64url characters,
 * unpadded, as RFC 8705's `x5t#S256`.
 *
 * Takes 64 hex digits (`082eb4…`), colon-separated hex (`08:2E:B4:…`, as
 * `X509Certificate.fingerprint256` and Envoy's `Hash` print it), base64 (as
 * Google Cloud's load balancer forwards it) and base64url, with or without
 * padding, and an optional `x5t#S256:`, `sha256:` or `sha-256:` prefix.
 * Surrounding whitespace is ignored.
 *
 * @throws TypeError for anything else, a SHA-1 fingerprint included.
 */
export function normalizeThumbprint(value: string): string {
  if (typeof value !== "string") {
    throw new TypeError(
      `normalizeThumbprint(): expected a string, got ${typeof value}`,
    );
  }
  let text = value.trim();
  const lower = text.slice(0, 9).toLowerCase();
  for (const prefix of PREFIXES) {
    if (lower.startsWith(prefix)) {
      text = text.slice(prefix.length);
      break;
    }
  }
  if (THUMBPRINT.test(text)) return text;
  if (HEX.test(text)) return Buffer.from(text, "hex").toString("base64url");
  if (COLON_HEX.test(text)) {
    return Buffer.from(text.replaceAll(":", ""), "hex").toString("base64url");
  }
  if (BASE64.test(text)) {
    const bytes = Buffer.from(text, "base64");
    if (bytes.length === 32) return bytes.toString("base64url");
  }
  throw new TypeError(
    `normalizeThumbprint(): not a SHA-256 thumbprint (64 hex digits, or 43 base64 or base64url characters): ${JSON.stringify(text.length > 80 ? `${text.slice(0, 80)}…` : text)}`,
  );
}

/** The text between a PEM certificate's armour lines, as one string. */
const PEM_CERTIFICATE =
  /-----BEGIN CERTIFICATE-----([\s\w+/=]+)-----END CERTIFICATE-----/g;

/**
 * Each certificate in `pem`, as DER, in the order they appear. Text outside
 * the `CERTIFICATE` blocks (a key, comments) is ignored.
 */
export function pemCertificates(pem: string): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (const match of pem.matchAll(PEM_CERTIFICATE)) {
    out.push(Uint8Array.fromBase64(match[1].replaceAll(/\s/g, "")));
  }
  return out;
}

/**
 * The thumbprint of a certificate, in the one form: the SHA-256 of its DER,
 * base64url, unpadded (43 characters).
 *
 * @param certificate An `X509Certificate`, its DER bytes, or a PEM string
 *   (the first certificate in it).
 * @throws TypeError when a PEM string holds no certificate.
 */
export function thumbprintOf(
  certificate: X509Certificate | Uint8Array | string,
): string {
  let der: Uint8Array;
  if (typeof certificate === "string") {
    const first = pemCertificates(certificate)[0];
    if (first === undefined) {
      throw new TypeError("thumbprintOf(): the PEM text holds no certificate");
    }
    der = first;
  } else if (certificate instanceof X509Certificate) {
    der = certificate.raw;
  } else {
    der = certificate;
  }
  return createHash("sha256").update(der).digest("base64url");
}
