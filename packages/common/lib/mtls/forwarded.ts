/**
 * Proxy mode: a proxy or gateway in front of the app terminates mTLS and
 * forwards the client's certificate, or its thumbprint, in a header.
 * `forwardedClientCertificate()` believes that header only from the proxies
 * it is told to trust, matched against the socket peer alone, and removes it
 * from every other request before anything downstream can read it.
 */
import { readError } from "@bunnery/contract/lib/readError";
import { createHash, X509Certificate } from "node:crypto";
import { ConfigError } from "../errors";
import type { BunRequest } from "../BunRequest";
import type { BunResponse } from "../BunResponse";
import type { NextFunction, RouterHandler } from "../types/general";
import { compileTrustProxy } from "../trustProxy";
import { normalizeIpAddress } from "../utils/native";
import {
  fromCertificate,
  fromThumbprint,
  hasFrontCertificate,
  setClientCertificate,
} from "./certificate";
import type { ClientCertificate } from "./certificate";
import { sendCertificateProblem } from "./problem";
import { normalizeThumbprint, pemCertificates } from "./thumbprint";

/** The formats `forwardedClientCertificate()` reads by name. */
export type ForwardedCertificatePreset =
  "rfc9440" | "envoy" | "aws-alb" | "gcp" | "nginx" | "cloudflare" | "traefik";

/** A header of the app's own naming, carrying a certificate or a thumbprint. */
export interface ForwardedCertificateHeader {
  /** The header's name, in any case. */
  readonly header: string;
  /**
   * The value is a SHA-256 thumbprint (hex, colon-hex, base64 or base64url),
   * read with `normalizeThumbprint`. Set this or `parse`.
   */
  readonly thumbprint?: true;
  /**
   * Reads the value: return the certificate (an `X509Certificate` or its
   * DER), a thumbprint string, or `undefined` for "no certificate". A throw
   * answers `400` (`client-certificate-malformed`). Set this or `thumbprint`.
   */
  readonly parse?: (
    value: string,
  ) => X509Certificate | Uint8Array | string | undefined;
}

/** Options of {@link forwardedClientCertificate}. */
export interface ForwardedClientCertificateOptions {
  /**
   * The proxy's format: a preset name, or a header of your own
   * ({@link ForwardedCertificateHeader}). Nothing is believed until this is
   * configured.
   */
  readonly from: ForwardedCertificatePreset | ForwardedCertificateHeader;
  /**
   * The proxies allowed to set the header: addresses, CIDR ranges and the
   * presets `trustProxy` takes (`loopback`, `linklocal`, `uniquelocal`), or a
   * function of the address. Matched against the **socket peer only**, never
   * an `X-Forwarded-For` entry; an IPv4-mapped IPv6 peer (`::ffff:10.0.0.4`)
   * is matched as IPv4. Required: trusting a proxy for the client's address
   * (the adapter's `trustProxy`) and trusting it to vouch for a certificate
   * are two decisions.
   */
  readonly proxies: string | readonly string[] | ((address: string) => boolean);
  /**
   * Overrides the preset's header name (`gcp` and `nginx` carry whatever name
   * the proxy's configuration gives them).
   */
  readonly header?: string;
  /**
   * Overrides the preset's "the proxy verified it" header (`gcp`:
   * `x-client-cert-chain-verified`, which must read `true`; `nginx`:
   * `x-ssl-client-verify`, which must read `SUCCESS`). A request whose flag
   * says otherwise has no certificate.
   */
  readonly verifiedHeader?: string;
  /**
   * Verify the forwarded certificate here as well, against these CAs (PEM
   * text, one or more certificates): its signature chain, its validity dates
   * and, when it has an extended key usage, `clientAuth`. Required for
   * `aws-alb` to read the load balancer's passthrough header
   * (`x-amzn-mtls-clientcert`), which carries the chain unverified; without
   * it `aws-alb` reads the verify-mode leaf header only.
   */
  readonly verify?: {
    /** The CA certificates the client's certificate must chain to, as PEM text. */
    readonly ca: string | readonly string[];
  };
  /**
   * The most distinct header values whose parsed certificate is kept, so the
   * same client's header is parsed once and not on every request. Default
   * `1024`; the oldest is dropped first.
   */
  readonly cacheSize?: number;
}

/** How a preset's value is read. */
type Format = "sf-binary" | "xfcc" | "url-pem" | "base64-list" | "thumbprint";

/** A compiled source: which headers, read how. */
interface Source {
  /** The header carrying the certificate, lower-cased. */
  readonly header: string;
  /** The verified-flag header, lower-cased, and the value it must hold. */
  readonly verified:
    { readonly header: string; readonly value: string } | undefined;
  /** The chain header, lower-cased (RFC 9440's `Client-Cert-Chain`). */
  readonly chainHeader: string | undefined;
  /** The value's format, or the app's reader. */
  readonly format: Format | ForwardedCertificateHeader["parse"];
}

/** Each preset's headers and format. */
const PRESETS: Readonly<
  Record<
    ForwardedCertificatePreset,
    {
      header: string;
      verified?: { header: string; value: string };
      chainHeader?: string;
      format: Format;
    }
  >
> = {
  rfc9440: {
    header: "client-cert",
    chainHeader: "client-cert-chain",
    format: "sf-binary",
  },
  cloudflare: {
    header: "client-cert",
    chainHeader: "client-cert-chain",
    format: "sf-binary",
  },
  envoy: { header: "x-forwarded-client-cert", format: "xfcc" },
  "aws-alb": { header: "x-amzn-mtls-clientcert-leaf", format: "url-pem" },
  gcp: {
    header: "client-cert",
    verified: { header: "x-client-cert-chain-verified", value: "true" },
    format: "sf-binary",
  },
  nginx: {
    header: "x-ssl-client-cert",
    verified: { header: "x-ssl-client-verify", value: "SUCCESS" },
    format: "url-pem",
  },
  traefik: { header: "x-forwarded-tls-client-cert", format: "base64-list" },
};

/** The load balancer's passthrough header, read by `aws-alb` with `verify`. */
const AWS_PASSTHROUGH = "x-amzn-mtls-clientcert";

/** `clientAuth`'s extended-key-usage OID. */
const CLIENT_AUTH = "1.3.6.1.5.5.7.3.2";

/** A header value that did not read as the format it claims. */
class MalformedHeader extends Error {}

/** Compiles the `from` option and its overrides into a {@link Source}. */
function compileSource(options: ForwardedClientCertificateOptions): Source {
  const { from } = options;
  if (typeof from === "string") {
    if (!Object.hasOwn(PRESETS, from)) {
      throw new ConfigError(
        `forwardedClientCertificate(): unknown "from" preset ${JSON.stringify(from)}; use one of ${Object.keys(PRESETS).join(", ")}, or { header, thumbprint: true } or { header, parse }`,
      );
    }
    const preset = PRESETS[from];
    const verifiedName = options.verifiedHeader ?? preset.verified?.header;
    const awsPassthrough = from === "aws-alb" && options.verify !== undefined;
    return {
      header: (
        options.header ?? (awsPassthrough ? AWS_PASSTHROUGH : preset.header)
      ).toLowerCase(),
      verified:
        verifiedName === undefined
          ? undefined
          : {
              header: verifiedName.toLowerCase(),
              value: preset.verified?.value ?? "true",
            },
      chainHeader: preset.chainHeader,
      format: preset.format,
    };
  }
  if (
    typeof from !== "object" ||
    from === null ||
    typeof from.header !== "string" ||
    from.header === ""
  ) {
    throw new ConfigError(
      'forwardedClientCertificate(): "from" must be a preset name or { header, thumbprint: true } or { header, parse }',
    );
  }
  if ((from.thumbprint === true) === (typeof from.parse === "function")) {
    throw new ConfigError(
      `forwardedClientCertificate(): the header ${JSON.stringify(from.header)} needs exactly one of thumbprint: true or parse`,
    );
  }
  return {
    header: from.header.toLowerCase(),
    verified:
      options.verifiedHeader === undefined
        ? undefined
        : { header: options.verifiedHeader.toLowerCase(), value: "true" },
    chainHeader: undefined,
    format: from.thumbprint === true ? "thumbprint" : from.parse!,
  };
}

/** Compiles `proxies` into a test of the (normalised) socket peer. */
function compileProxies(
  proxies: ForwardedClientCertificateOptions["proxies"],
): (address: string) => boolean {
  if (typeof proxies === "function") return proxies;
  const list =
    typeof proxies === "string"
      ? proxies.split(",").map((entry) => entry.trim())
      : proxies;
  if (
    !Array.isArray(list) ||
    list.length === 0 ||
    list.some((entry) => typeof entry !== "string" || entry === "")
  ) {
    throw new ConfigError(
      'forwardedClientCertificate(): "proxies" must name at least one proxy address, CIDR range or preset (the socket peers allowed to set the header)',
    );
  }
  let trust;
  try {
    trust = compileTrustProxy(list);
  } catch (error) {
    throw new ConfigError(
      `forwardedClientCertificate(): "proxies" holds an entry that is not an address, CIDR range or preset: ${readError(error).message}`,
    );
  }
  return (address) => trust(address, 0);
}

/** Reads RFC 8941's byte sequence (`:base64:`). */
function readByteSequence(value: string): Uint8Array {
  const text = value.trim();
  if (
    text.length < 3 ||
    text.charCodeAt(0) !== 58 ||
    text.charCodeAt(text.length - 1) !== 58
  ) {
    throw new MalformedHeader("not a structured-field byte sequence");
  }
  try {
    return Uint8Array.fromBase64(text.slice(1, -1));
  } catch {
    throw new MalformedHeader("not base64");
  }
}

/** Reads a URL-encoded PEM's certificates, as DER. */
function readUrlPem(value: string): Uint8Array[] {
  let pem: string;
  try {
    pem = decodeURIComponent(value);
  } catch {
    throw new MalformedHeader("not URL-encoded");
  }
  const certificates = pemCertificates(pem);
  if (certificates.length === 0)
    throw new MalformedHeader("no PEM certificate");
  return certificates;
}

/** Splits `text` on `separator` outside double quotes. */
function splitOutsideQuotes(text: string, separator: number): string[] {
  const out: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 92 /* \ */ && quoted) i++;
    else if (c === 34 /* " */) quoted = !quoted;
    else if (c === separator && !quoted) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  if (quoted) throw new MalformedHeader("an unterminated quoted value");
  out.push(text.slice(start));
  return out;
}

/** Unquotes an XFCC value (`"…"` with `\"` escapes), or returns it as is. */
function unquote(value: string): string {
  return value.length >= 2 && value.charCodeAt(0) === 34
    ? value.slice(1, -1).replaceAll(/\\(.)/g, "$1")
    : value;
}

/**
 * Reads the XFCC element the nearest proxy added (the last one): its `Cert`
 * (a URL-encoded PEM) checked against its `Hash` when both are there, or its
 * `Hash` alone.
 */
function readXfcc(value: string): X509Certificate | string {
  const elements = splitOutsideQuotes(value, 44 /* , */);
  const element = elements[elements.length - 1];
  let cert: string | undefined;
  let hash: string | undefined;
  for (const pair of splitOutsideQuotes(element, 59 /* ; */)) {
    const eq = pair.indexOf("=");
    if (eq === -1) throw new MalformedHeader("a pair without '='");
    const key = pair.slice(0, eq).trim().toLowerCase();
    if (key === "cert") cert = unquote(pair.slice(eq + 1).trim());
    else if (key === "hash") hash = unquote(pair.slice(eq + 1).trim());
  }
  if (cert !== undefined) {
    const certificate = toCertificate(readUrlPem(cert)[0]);
    if (hash !== undefined) {
      const digest = createHash("sha256").update(certificate.raw).digest("hex");
      if (digest !== hash.toLowerCase()) {
        throw new MalformedHeader("its Hash does not match its Cert");
      }
    }
    return certificate;
  }
  if (hash !== undefined) return readThumbprint(hash);
  throw new MalformedHeader("neither Cert nor Hash");
}

/** Reads a thumbprint, or throws {@link MalformedHeader}. */
function readThumbprint(value: string): string {
  try {
    return normalizeThumbprint(value);
  } catch {
    throw new MalformedHeader("not a SHA-256 thumbprint");
  }
}

/** Parses DER, or throws {@link MalformedHeader}. */
function toCertificate(der: Uint8Array): X509Certificate {
  try {
    return new X509Certificate(der);
  } catch {
    throw new MalformedHeader("not an X.509 certificate");
  }
}

/** `Date.parse`, read once: the compiler then knows what it holds. */
const parseDate = Date.parse;

/** A certificate and its validity dates, in ms, read once. */
interface Dated {
  /** The certificate. */
  readonly certificate: X509Certificate;
  /** Its `validFrom`, in ms. */
  readonly from: number;
  /** Its `validTo`, in ms. */
  readonly to: number;
}

/** `certificate` with its validity dates read. */
function dated(certificate: X509Certificate): Dated {
  return {
    certificate,
    from: parseDate(certificate.validFrom),
    to: parseDate(certificate.validTo),
  };
}

/** The parsed CA certificates of `verify.ca`, their dates read at setup. */
function compileCas(ca: string | readonly string[]): readonly Dated[] {
  const out: Dated[] = [];
  for (const pem of typeof ca === "string" ? [ca] : ca) {
    for (const der of pemCertificates(String(pem)))
      out.push(dated(new X509Certificate(der)));
  }
  if (out.length === 0) {
    throw new ConfigError(
      "forwardedClientCertificate(): verify.ca holds no PEM certificate",
    );
  }
  return out;
}

/**
 * Verifies `leaf` against `cas` through the intermediates in `chain`: each
 * link issued and signed by the next, every certificate in its validity
 * dates, and the leaf allowed `clientAuth` when it lists key usages.
 *
 * @returns The earliest `validTo` (ms) along the verified path, after which
 *   the answer no longer holds; `-1` when it does not verify.
 */
function verifyChain(
  leaf: X509Certificate,
  chain: readonly X509Certificate[],
  cas: readonly Dated[],
  now: number,
): number {
  const usages = leaf.keyUsage;
  if (
    usages !== undefined &&
    usages.length > 0 &&
    !usages.includes(CLIENT_AUTH)
  ) {
    return -1;
  }
  let current = leaf;
  let until = Infinity;
  for (let depth = 0; depth <= chain.length; depth++) {
    const from = parseDate(current.validFrom);
    const to = parseDate(current.validTo);
    if (from > now || now > to) return -1;
    if (to < until) until = to;
    for (const ca of cas) {
      if (
        current.checkIssued(ca.certificate) &&
        current.verify(ca.certificate.publicKey)
      ) {
        if (ca.from > now || now > ca.to) return -1;
        return ca.to < until ? ca.to : until;
      }
    }
    const issuer = chain.find(
      (candidate) =>
        candidate !== current &&
        current.checkIssued(candidate) &&
        current.verify(candidate.publicKey),
    );
    if (issuer === undefined || !issuer.ca) return -1;
    current = issuer;
  }
  return -1;
}

/** A parsed certificate and when the cached entry stops being valid. */
interface Cached {
  /** The certificate to report. */
  readonly certificate: ClientCertificate;
  /**
   * When `verify` checked it, the earliest `validTo` (ms) along the verified
   * path, the leaf's or a CA's or intermediate's; `Infinity` otherwise.
   */
  readonly until: number;
}

/**
 * Believes a client certificate forwarded by a proxy in front of the app,
 * and only from that proxy.
 *
 * ```ts
 * app.use(forwardedClientCertificate({
 *   from: "envoy",                       // or "rfc9440", "aws-alb", "gcp", "nginx", "cloudflare", "traefik", or { header, thumbprint: true }
 *   proxies: ["10.0.0.0/8"],             // matched against the socket peer only
 * }));
 * ```
 *
 * - From a trusted proxy, the header is read and `clientCertificate(req)`
 *   reports it (`source: "proxy"`). No header means no certificate.
 * - From any other peer, every header the format reads is **removed from
 *   the request** before later middleware or the handler runs, so nothing
 *   downstream can read a forged value; `clientCertificate(req)` then
 *   reports only what the listener itself verified.
 * - A value from a trusted proxy that does not read as its format answers
 *   `400` `application/problem+json` (`client-certificate-malformed`): a
 *   proxy sending garbage is a misconfiguration.
 * - The same header value is parsed once and kept (see `cacheSize`), so a
 *   client's repeated requests cost a `Map` lookup.
 *
 * @throws ConfigError at setup for an unknown preset, an empty or invalid
 *   `proxies`, or a `verify.ca` holding no certificate.
 */
export function forwardedClientCertificate(
  options: ForwardedClientCertificateOptions,
): RouterHandler {
  if (typeof options !== "object" || options === null) {
    throw new ConfigError(
      "forwardedClientCertificate(): expected an options object with `from` and `proxies`",
    );
  }
  const source = compileSource(options);
  const trusted = compileProxies(options.proxies);
  const cas =
    options.verify === undefined ? undefined : compileCas(options.verify.ca);
  const cacheSize = options.cacheSize ?? 1024;
  if (!Number.isInteger(cacheSize) || cacheSize < 0) {
    throw new ConfigError(
      `forwardedClientCertificate(): cacheSize must be a whole number from 0 up, got ${String(cacheSize)}`,
    );
  }
  const { header, verified, chainHeader, format } = source;
  const cache = new Map<string, Cached>();

  /** Reads `value` into a certificate; throws {@link MalformedHeader}. */
  const read = (value: string, req: BunRequest, now: number): Cached => {
    let parsed: X509Certificate | string;
    let chain: readonly X509Certificate[] = [];
    if (format === "sf-binary") {
      parsed = toCertificate(readByteSequence(value));
      if (cas !== undefined && chainHeader !== undefined) {
        const chainValue = req.getHeader(chainHeader);
        if (chainValue !== null) {
          chain = splitOutsideQuotes(chainValue, 44).map((member) =>
            toCertificate(readByteSequence(member)),
          );
        }
      }
    } else if (format === "url-pem") {
      const certificates = readUrlPem(value).map(toCertificate);
      parsed = certificates[0]!;
      chain = certificates.slice(1);
    } else if (format === "base64-list") {
      const members = value.split(",");
      const certificates = members.map((member) => {
        try {
          return toCertificate(Uint8Array.fromBase64(member.trim()));
        } catch (error) {
          throw error instanceof MalformedHeader
            ? error
            : new MalformedHeader("not base64");
        }
      });
      parsed = certificates[0]!;
      chain = certificates.slice(1);
    } else if (format === "xfcc") {
      parsed = readXfcc(value);
    } else if (format === "thumbprint") {
      parsed = readThumbprint(value);
    } else {
      let result;
      try {
        result = format!(value);
      } catch {
        throw new MalformedHeader("the parse function threw");
      }
      if (result === undefined) {
        throw new MalformedHeader("");
      }
      parsed =
        typeof result === "string"
          ? readThumbprint(result)
          : result instanceof X509Certificate
            ? result
            : toCertificate(result);
    }
    if (typeof parsed === "string") {
      if (cas !== undefined) {
        throw new MalformedHeader(
          "a thumbprint cannot be verified against verify.ca",
        );
      }
      return { certificate: fromThumbprint(parsed, "proxy"), until: Infinity };
    }
    let until = Infinity;
    if (cas !== undefined) {
      until = verifyChain(parsed, chain, cas, now);
      if (until < 0) {
        throw new MalformedHeader("it does not verify against verify.ca");
      }
    }
    return { certificate: fromCertificate(parsed, "proxy"), until };
  };

  return function forwardedClientCertificateMiddleware(
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
  ) {
    const peer = req.socketAddress?.address;
    const address = peer === undefined ? undefined : normalizeIpAddress(peer);
    if (
      address === undefined ||
      address === null ||
      !trusted(address) ||
      // A certificate from serveMtls() was verified at a handshake: keep it.
      hasFrontCertificate(req)
    ) {
      if (req.hasHeader(header)) req.removeHeader(header);
      if (verified !== undefined && req.hasHeader(verified.header)) {
        req.removeHeader(verified.header);
      }
      if (chainHeader !== undefined && req.hasHeader(chainHeader)) {
        req.removeHeader(chainHeader);
      }
      return next();
    }
    const value = req.getHeader(header);
    if (
      value === null ||
      value === "" ||
      (verified !== undefined &&
        req.getHeader(verified.header) !== verified.value)
    ) {
      setClientCertificate(req, undefined);
      return next();
    }
    const now = Date.now();
    let entry = cache.get(value);
    if (entry !== undefined && now > entry.until) {
      cache.delete(value);
      entry = undefined;
    }
    if (entry === undefined) {
      try {
        // A chain read alongside is part of the verdict, so such a value is
        // not cached on its own.
        entry = read(value, req, now);
      } catch (error) {
        if (!(error instanceof MalformedHeader)) throw error;
        if (error.message === "") {
          setClientCertificate(req, undefined);
          return next();
        }
        sendCertificateProblem(
          res,
          400,
          "client-certificate-malformed",
          `The ${header} header from the proxy is not valid: ${error.message}.`,
        );
        return;
      }
      if (cacheSize > 0 && !(cas !== undefined && chainHeader !== undefined)) {
        if (cache.size >= cacheSize) {
          cache.delete(cache.keys().next().value!);
        }
        cache.set(value, entry);
      }
    }
    setClientCertificate(req, entry.certificate);
    return next();
  };
}
