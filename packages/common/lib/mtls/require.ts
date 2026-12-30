/**
 * Authorising by certificate: `requireClientCertificate()` refuses a request
 * without a believed client certificate, or with one that matches nothing.
 */
import { readError } from "@bunnery/contract/lib/readError";
import { ConfigError } from "../errors";
import type { BunRequest } from "../BunRequest";
import type { BunResponse } from "../BunResponse";
import type { NextFunction, RouterHandler } from "../types/general";
import { clientCertificate } from "./certificate";
import type { ClientCertificate } from "./certificate";
import { sendCertificateProblem } from "./problem";
import { normalizeThumbprint } from "./thumbprint";

/** A list of thumbprints, as a `Set` or an array. */
export type ThumbprintList = ReadonlySet<string> | readonly string[];

/** Options of {@link requireClientCertificate}. Without any, any believed certificate passes. */
export interface RequireClientCertificateOptions {
  /**
   * The certificates allowed, by SHA-256 thumbprint (any form
   * `normalizeThumbprint` reads). During a rotation, list the old and the new
   * one. Or a function returning the current list, in the one form (43
   * base64url characters), synchronously or as a promise, for a registry the
   * app keeps (its own cache in front of a database). A request verified by
   * a `Bun.serve` listener has no thumbprint, so it never matches this.
   */
  readonly thumbprints?:
    | Iterable<string>
    | ((req: BunRequest) => ThumbprintList | Promise<ThumbprintList>);
  /** The URI subject alternative names allowed (SPIFFE IDs), matched exactly. */
  readonly uris?: Iterable<string>;
  /** A test of your own; the request passes when it returns `true`. */
  readonly match?: (
    certificate: ClientCertificate,
    req: BunRequest,
  ) => boolean | Promise<boolean>;
}

/** Whether `list` is the set form of a {@link ThumbprintList}. */
function isThumbprintSet(list: ThumbprintList): list is ReadonlySet<string> {
  return list instanceof Set;
}

/** Whether `list` holds `value`. */
function has(list: ThumbprintList, value: string): boolean {
  return isThumbprintSet(list) ? list.has(value) : list.includes(value);
}

/**
 * Refuses a request unless `clientCertificate(req)` reports a certificate
 * that matches one of `thumbprints`, `uris` or `match` (any one is enough);
 * with none of the three given, any believed certificate passes.
 *
 * ```ts
 * router.post("/partner/orders",
 *   requireClientCertificate({ thumbprints: ["CC60__qPq8xqEm_2DIxw7bpyjcgphI3r7K3_DlM8pds"] }),
 *   handler);
 * ```
 *
 * - No certificate: `401` `application/problem+json`, `code`
 *   `client-certificate-required`.
 * - A certificate that matches nothing: `401`, `client-certificate-unknown`.
 *
 * A thumbprint is not a secret, so the lookup is a plain `Set` lookup.
 *
 * @throws ConfigError at setup for a thumbprint that does not read as one.
 */
export function requireClientCertificate(
  options: RequireClientCertificateOptions = {},
): RouterHandler {
  const { match } = options;
  let staticThumbprints: ReadonlySet<string> | undefined;
  let dynamicThumbprints:
    ((req: BunRequest) => ThumbprintList | Promise<ThumbprintList>) | undefined;
  if (typeof options.thumbprints === "function") {
    dynamicThumbprints = options.thumbprints;
  } else if (options.thumbprints !== undefined) {
    const set = new Set<string>();
    for (const value of options.thumbprints) {
      try {
        set.add(normalizeThumbprint(value));
      } catch (error) {
        throw new ConfigError(
          `requireClientCertificate(): ${readError(error).message}`,
        );
      }
    }
    staticThumbprints = set;
  }
  const uris = options.uris === undefined ? undefined : new Set(options.uris);
  if (match !== undefined && typeof match !== "function") {
    throw new ConfigError(
      "requireClientCertificate(): match must be a function",
    );
  }
  const anyCertificate =
    staticThumbprints === undefined &&
    dynamicThumbprints === undefined &&
    uris === undefined &&
    match === undefined;

  const unknown = (res: BunResponse) => {
    sendCertificateProblem(
      res,
      401,
      "client-certificate-unknown",
      "The client certificate is not one this route accepts.",
    );
  };

  /** The asynchronous rest of the check, once a promise is involved. */
  const finish = async (
    certificate: ClientCertificate,
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
    pending: Promise<ThumbprintList> | undefined,
    matched: Promise<boolean> | undefined,
  ) => {
    const thumbprint = certificate.thumbprint;
    if (
      pending !== undefined &&
      thumbprint !== undefined &&
      has(await pending, thumbprint)
    ) {
      return next();
    }
    if (matched !== undefined) {
      if ((await matched) === true) return next();
    } else if (
      match !== undefined &&
      (await match(certificate, req)) === true
    ) {
      return next();
    }
    return unknown(res);
  };

  return function requireClientCertificateMiddleware(
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
  ) {
    const certificate = clientCertificate(req);
    if (certificate === undefined) {
      sendCertificateProblem(
        res,
        401,
        "client-certificate-required",
        "This route requires a client certificate.",
      );
      return;
    }
    if (anyCertificate) return next();
    const thumbprint = certificate.thumbprint;
    if (
      thumbprint !== undefined &&
      staticThumbprints?.has(thumbprint) === true
    ) {
      return next();
    }
    if (uris !== undefined) {
      for (const uri of certificate.uris) if (uris.has(uri)) return next();
    }
    let pending: Promise<ThumbprintList> | undefined;
    if (dynamicThumbprints !== undefined && thumbprint !== undefined) {
      const list = dynamicThumbprints(req);
      if (list instanceof Promise) pending = list;
      else if (has(list, thumbprint)) return next();
    }
    if (pending === undefined && match === undefined) return unknown(res);
    if (pending === undefined) {
      const matched = match!(certificate, req);
      if (matched === true) return next();
      if (!(matched instanceof Promise)) return unknown(res);
      return finish(certificate, req, res, next, undefined, matched);
    }
    return finish(certificate, req, res, next, pending, undefined);
  };
}
