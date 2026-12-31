/**
 * `partnerRegistry()`: partner clients and the gateway's partner settings
 * kept in a security store. A client is read once and kept; the store's
 * change feed (pushed, or polled every 250 ms) drops the client a write
 * names, so a revoked client or a rotated key applies on the next call
 * after the feed shows it, and everything kept is dropped every 60 s
 * whatever the feed said. HMAC signing secrets are stored as base64url
 * text, which a store built with `sealedFields()` seals.
 */
import type { Logger } from "@bunnery/common";
import { readError } from "@bunnery/contract";
import { isOneOf, isRecord } from "../policy/unchecked";
import type { SecurityStoreDriver, StoredDoc } from "../store/types";
import { bodyOf } from "../store/bodies";
import type { ForwardedCertificatePreset } from "@bunnery/common/mtls";
import type {
  PartnerChange,
  PartnerClient,
  PartnerRegistry,
  PartnerRegistryOptions,
  PartnerSettings,
  PartnerWrite,
  UnreadablePartnerSecret,
} from "./types";
import {
  ConfigError,
  compileTrustProxy,
  createLogger,
  isArray,
  resolveLogger,
} from "@bunnery/common";
import { partnerClientError, validatePartnerClient } from "./validate";
import { MAX_PROXIES, parseOrigin } from "./verification";

/** The settings document's id: one per store. */
export const PARTNER_SETTINGS_ID = "default";

/** The default feed poll, in milliseconds (the policy follower's). */
const DEFAULT_POLL_MS = 250;

/** How often everything kept is dropped whatever the feed said, in milliseconds. */
const RECONCILE_MS = 60_000;
/** How often `partners.sealed-unreadable` is raised again while a secret is unreadable. */
const WARNING_REPEAT_MS = 60_000;

/** The most changes read from the feed at once. */
const FEED_PAGE = 500;

/** The least time between two logs of the feed failing. */
const FEED_LOG_INTERVAL_MS = 10_000;

/** The most client ids remembered as absent, the oldest forgotten first. */
export const MISSING_MAX = 1_024;

/** The most key ids a client's history keeps, the oldest forgotten first. */
export const KEY_ID_HISTORY_MAX = 1_000;

/** The longest `by`. */
const MAX_BY = 200;

/** The longest `reason`. */
const MAX_REASON = 500;

/** The kinds of credential a key id names, as messages say them. */
const CREDENTIAL_KINDS = [
  "a client secret",
  "a client assertion key",
  "a client certificate",
  "an HMAC signing secret",
  "an Ed25519 signing key",
] as const;

/** The kind of credential a key id names, as messages say it. */
type CredentialKind = (typeof CREDENTIAL_KINDS)[number];

/** The members the store adds to a client: who changed it, why, and every key id it ever had. */
export interface StoredMeta {
  /** Who made the last change. */
  readonly changedBy: string;
  /** Why. */
  readonly changeReason: string;
  /** Every key id the client ever had, and the kind of credential it named. */
  readonly keyIds: Readonly<Record<string, CredentialKind>>;
}

/** A client's HMAC request signing. */
type HmacSigning = Extract<
  PartnerClient["requestSigning"],
  { readonly alg: "hmac-sha256" }
>;

/** A client's request signing as stored: its HMAC secrets as base64url text. */
export type StoredRequestSigning =
  | Exclude<PartnerClient["requestSigning"], HmacSigning>
  | (Omit<HmacSigning, "secrets"> & {
      /** The live secrets, each as base64url text. */
      readonly secrets: readonly (Omit<
        HmacSigning["secrets"][number],
        "secret"
      > & {
        /** The secret's bytes, base64url, unpadded. */
        readonly secret: string;
      })[];
    });

/** A client's body in the store: no `revision` (the store's is used), its HMAC secrets as base64url text, and {@link StoredMeta}. */
export type StoredClient = Omit<
  PartnerClient,
  "revision" | "requestSigning"
> & {
  /** How its calls are signed, its secrets as text. */
  readonly requestSigning: StoredRequestSigning;
} & StoredMeta;

/** The gateway settings' body in the store: the settings, and who changed them and why. */
export type StoredSettings = PartnerSettings & Partial<StoredMeta>;

/**
 * A sealed field that did not open, as `./sealing`'s `SealedFieldError`
 * describes it. Recognised by its name rather than imported: `./sealing`
 * needs the optional peer @bunnery/cache, which `./partners` must not.
 */
interface SealedFailure extends Error {
  /** Why it did not open. */
  readonly reason: string;
  /** The sealing key id its envelope names, when it names one. */
  readonly keyId: string | undefined;
}

/** Whether `error` is a sealed field that did not open because its key is gone or its value was changed. */
function isUnreadable(error: unknown): error is SealedFailure {
  return (
    error instanceof Error &&
    error.name === "SealedFieldError" &&
    "reason" in error &&
    (error.reason === "unknown-key" || error.reason === "auth")
  );
}

/** One of a client's credential lists, its entries still to be read. */
type CredentialList = Parameters<typeof isRecord>[0][];

/** Each credential's key id in `client`, and its kind. */
function credentialKinds<TClient>(
  client: TClient,
): Map<string, CredentialKind> {
  const kinds = new Map<string, CredentialKind>();
  if (!isRecord(client)) return kinds;
  const add = <TList>(list: TList, kind: CredentialKind): void => {
    if (!isArray(list)) return;
    for (const entry of list)
      if (isRecord(entry) && typeof entry.keyId === "string")
        kinds.set(entry.keyId, kind);
  };
  const auth = client.clientAuth;
  if (isRecord(auth)) {
    if (auth.method === "client_secret") add(auth.secrets, "a client secret");
    else if (auth.method === "private_key_jwt")
      add(auth.keys, "a client assertion key");
    else if (auth.method === "tls_client_auth")
      add(auth.thumbprints, "a client certificate");
  }
  const signing = client.requestSigning;
  if (isRecord(signing)) {
    if (signing.alg === "hmac-sha256")
      add(signing.secrets, "an HMAC signing secret");
    else if (signing.alg === "ed25519")
      add(signing.keys, "an Ed25519 signing key");
  }
  return kinds;
}

/** Each credential list of a client (sign-in and signing), whatever its kind. */
function credentialLists<TClient>(client: TClient): CredentialList[] {
  if (!isRecord(client)) return [];
  const lists: CredentialList[] = [];
  const auth = client.clientAuth;
  if (isRecord(auth)) {
    const list =
      auth.method === "client_secret"
        ? auth.secrets
        : auth.method === "private_key_jwt"
          ? auth.keys
          : auth.method === "tls_client_auth"
            ? auth.thumbprints
            : undefined;
    if (isArray(list)) lists.push(list);
  }
  const signing = client.requestSigning;
  if (isRecord(signing)) {
    const list =
      signing.alg === "hmac-sha256"
        ? signing.secrets
        : signing.alg === "ed25519"
          ? signing.keys
          : undefined;
    if (isArray(list)) lists.push(list);
  }
  return lists;
}

/**
 * When each credential a stored client holds was first stored, by key id:
 * `undefined` for one stored before that was recorded.
 */
function registrationsOf<TStored>(
  stored: TStored,
): Map<string, number | undefined> {
  const out = new Map<string, number | undefined>();
  for (const list of credentialLists(stored))
    for (const entry of list)
      if (isRecord(entry) && typeof entry.keyId === "string")
        out.set(
          entry.keyId,
          typeof entry.registeredAt === "number"
            ? entry.registeredAt
            : undefined,
        );
  return out;
}

/**
 * `list` with each credential's `registeredAt`: the stored one for a
 * credential the client already holds (none when it was stored before that
 * was recorded, and never the value given), the one given or `at` for a new one.
 */
function registered<
  T extends { readonly keyId: string; readonly registeredAt?: number },
>(
  list: readonly T[],
  before: ReadonlyMap<string, number | undefined>,
  at: number,
): (Omit<T, "registeredAt"> & { readonly registeredAt?: number })[] {
  return list.map((entry) => {
    const { registeredAt: given, ...rest } = entry;
    if (!before.has(entry.keyId)) return { ...rest, registeredAt: given ?? at };
    const was = before.get(entry.keyId);
    return was === undefined ? rest : { ...rest, registeredAt: was };
  });
}

/** `client` with every credential's `registeredAt` (see {@link registered}). */
function withRegistrations<
  C extends Pick<PartnerClient, "clientAuth" | "requestSigning">,
>(client: C, before: ReadonlyMap<string, number | undefined>, at: number): C {
  const auth = client.clientAuth;
  const clientAuth: PartnerClient["clientAuth"] =
    auth.method === "client_secret"
      ? { ...auth, secrets: registered(auth.secrets, before, at) }
      : auth.method === "private_key_jwt"
        ? { ...auth, keys: registered(auth.keys, before, at) }
        : { ...auth, thumbprints: registered(auth.thumbprints, before, at) };
  const signing = client.requestSigning;
  const requestSigning: PartnerClient["requestSigning"] =
    signing.alg === "hmac-sha256"
      ? { ...signing, secrets: registered(signing.secrets, before, at) }
      : signing.alg === "ed25519"
        ? { ...signing, keys: registered(signing.keys, before, at) }
        : signing;
  return { ...client, clientAuth, requestSigning };
}

/** Checks a change's `ifRevision`, `by` and `reason`; throws a `ConfigError`. */
function checkChange(change: PartnerChange, what: string): void {
  if (!isRecord(change))
    throw new ConfigError(
      `partnerRegistry(): ${what}: the change must be { ifRevision, by, reason }`,
    );
  if (
    change.ifRevision !== null &&
    !(Number.isSafeInteger(change.ifRevision) && change.ifRevision >= 1)
  )
    throw new ConfigError(
      `partnerRegistry(): ${what}: ifRevision must be the stored revision, or null for a new document`,
    );
  if (
    typeof change.by !== "string" ||
    change.by.trim() === "" ||
    change.by.length > MAX_BY
  )
    throw new ConfigError(
      `partnerRegistry(): ${what}: by must say who made the change, in 1 to ${MAX_BY} characters`,
    );
  if (
    typeof change.reason !== "string" ||
    change.reason.trim() === "" ||
    change.reason.length > MAX_REASON
  )
    throw new ConfigError(
      `partnerRegistry(): ${what}: reason must say why, in 1 to ${MAX_REASON} characters`,
    );
}

/** Checks settings by the rules `partnerVerification()` applies to the same options; throws a `ConfigError`. */
/** The proxies' conventions `forwardedClientCertificate()` knows. */
export const CERTIFICATE_PRESETS: readonly ForwardedCertificatePreset[] =
  Object.freeze([
    "rfc9440",
    "envoy",
    "aws-alb",
    "gcp",
    "nginx",
    "cloudflare",
    "traefik",
  ]);

/** A header name, lower-case. */
const HEADER_NAME = /^[a-z0-9!#$%&'*+.^_`|~-]{1,100}$/;

/** The settings' certificate source, checked; `fail` is called on one that is not. */
function checkCertificate<TCertificate>(
  certificate: TCertificate,
  fail: (message: string) => never,
): NonNullable<PartnerSettings["certificate"]> {
  const from = isRecord(certificate) ? certificate.from : undefined;
  if (
    !isRecord(certificate) ||
    Object.keys(certificate).some((key) => key !== "from")
  )
    fail("certificate must be { from }");
  if (typeof from === "string") {
    if (!isOneOf(from, CERTIFICATE_PRESETS))
      fail(
        `certificate.from must be one of ${CERTIFICATE_PRESETS.join(", ")} or { header }, not ${JSON.stringify(from)}`,
      );
    else return { from };
  }
  if (
    !isRecord(from) ||
    typeof from.header !== "string" ||
    !HEADER_NAME.test(from.header) ||
    (from.thumbprint !== undefined && from.thumbprint !== true) ||
    Object.keys(from).some((key) => key !== "header" && key !== "thumbprint")
  )
    fail(
      "certificate.from must be a preset or { header, thumbprint? }, the header's name in lower case",
    );
  return {
    from: {
      header: from.header,
      ...(from.thumbprint === true ? { thumbprint: true } : {}),
    },
  };
}

/**
 * The settings' certificate source as a request gave it, checked as
 * `putSettings()` checks it, throwing its `ConfigError`.
 *
 * @internal
 */
export function readCertificateSource(
  certificate: unknown,
): NonNullable<PartnerSettings["certificate"]> {
  return checkCertificate(certificate, (message) => {
    throw new ConfigError(`partnerRegistry(): settings: ${message}`);
  });
}

/**
 * Checks the gateway settings as `putSettings()` does, throwing its
 * `ConfigError`.
 *
 * @internal
 */
export function checkSettings(settings: PartnerSettings): void {
  const fail = (message: string): never => {
    throw new ConfigError(`partnerRegistry(): settings: ${message}`);
  };
  if (!isRecord(settings)) fail("must be an object");
  for (const key of Object.keys(settings))
    if (
      key !== "publicOrigin" &&
      key !== "tokenEndpoint" &&
      key !== "proxies" &&
      key !== "floor" &&
      key !== "certificate"
    )
      fail(
        `${key} is not a setting: publicOrigin, tokenEndpoint, proxies, floor and certificate are`,
      );
  if (parseOrigin(settings.publicOrigin) !== settings.publicOrigin)
    fail(
      `publicOrigin must be an origin such as "https://api.example.com", not ${JSON.stringify(settings.publicOrigin)}`,
    );
  if (settings.tokenEndpoint !== undefined) {
    let url: URL | undefined;
    try {
      url = new URL(settings.tokenEndpoint);
    } catch {
      url = undefined;
    }
    if (
      url === undefined ||
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.search !== "" ||
      url.hash !== ""
    )
      fail(
        `tokenEndpoint must be the token endpoint's URL, such as "https://api.example.com/oauth/token", not ${JSON.stringify(settings.tokenEndpoint)}`,
      );
  }
  const proxies = settings.proxies;
  if (proxies !== undefined) {
    if (
      !Array.isArray(proxies) ||
      proxies.length > MAX_PROXIES ||
      proxies.some((entry) => typeof entry !== "string")
    )
      fail(
        `proxies must be a list of at most ${MAX_PROXIES} addresses and ranges`,
      );
    if (proxies.length > 0) {
      try {
        compileTrustProxy(Array.from(proxies));
      } catch (error) {
        fail(`proxies: ${readError(error).message}`);
      }
    }
  }
  if (settings.certificate !== undefined)
    checkCertificate(settings.certificate, fail);
  if (
    settings.floor !== undefined &&
    settings.floor !== "production" &&
    settings.floor !== "always" &&
    settings.floor !== "off"
  )
    fail(
      `floor must be "production", "always" or "off", not ${JSON.stringify(settings.floor)}`,
    );
}

/**
 * Keeps partner clients and the gateway's partner settings in a security
 * store, and answers `partnerVerification({ clients })` from memory.
 * Throws @bunnery/common's `ConfigError` for options it cannot use.
 *
 * ```ts
 * const registry = partnerRegistry({ store });
 * const partners = partnerVerification({
 *   ...(await registry.settings()),
 *   clients: registry.clients,
 *   token: (req) => verifyAccessToken(req),
 *   replay: replayStore(cache),
 * });
 * ```
 *
 * A client's sealed HMAC signing secret that no longer opens (the store's
 * sealing key left its ring, or the value was changed) is logged once per
 * client and key id, as an error naming both and never a value, and is
 * answered as a credential that is never live: a call signed with it is
 * refused as `signature-unknown-key` while the client's other settings
 * still apply.
 */
export function partnerRegistry(
  options: PartnerRegistryOptions,
): PartnerRegistry {
  if (!isRecord(options))
    throw new ConfigError("partnerRegistry(): options are required");
  const store: SecurityStoreDriver = options.store;
  if (
    !isRecord(store) ||
    typeof store.get !== "function" ||
    typeof store.changesSince !== "function"
  )
    throw new ConfigError(
      "partnerRegistry(): store must be a security store from ./store, such as sqliteStore() or postgresStore()",
    );
  const pollMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
  if (!Number.isSafeInteger(pollMs) || pollMs < 10)
    throw new ConfigError(
      "partnerRegistry(): pollIntervalMs must be a whole number of milliseconds, 10 or more",
    );
  const logger: Logger = resolveLogger(
    options.logger,
    createLogger({ name: "bun-security" }),
  );
  const security = options.security;
  if (
    security !== undefined &&
    (!isRecord(security) ||
      (security.reportWarning !== undefined &&
        typeof security.reportWarning !== "function"))
  )
    throw new ConfigError(
      "partnerRegistry(): security must be the engine createSecurity() returns",
    );
  /** The engine's `reportWarning`, when it has one: a `Security` written by hand may not. */
  const reportWarning = security?.reportWarning;

  /** Clients read since the feed last named them, as their read. */
  const cache = new Map<string, Promise<PartnerClient | null>>();
  /** Client ids read as absent, oldest first. */
  const missing = new Set<string>();
  let settingsCache: Promise<PartnerSettings | null> | undefined;
  /** Unreadable secrets, by client id and key id. */
  const unreadable = new Map<string, UnreadablePartnerSecret>();
  /** The feed position read up to; `undefined` until read, and while the feed fails: nothing is kept then. */
  let position: bigint | undefined;
  let feedLoggedAt = -Infinity;
  let closed = false;
  let reading: Promise<void> | undefined;

  /** Forgets everything kept. */
  const forgetAll = (): void => {
    cache.clear();
    missing.clear();
    settingsCache = undefined;
  };

  /** Reads the feed from `position`, forgetting what it names. */
  const readFeed = async (): Promise<void> => {
    try {
      if (position === undefined) {
        const { head } = await store.changesSince(0n, 1);
        forgetAll();
        position = head;
        return;
      }
      for (;;) {
        const page = await store.changesSince(position, FEED_PAGE);
        for (const change of page.changes) {
          if (change.kind === "partnerClient") {
            cache.delete(change.id);
            missing.delete(change.id);
          } else if (change.kind === "partnerSettings") {
            settingsCache = undefined;
          }
          position = change.seq;
        }
        if (page.changes.length < FEED_PAGE) break;
      }
    } catch (error) {
      // Keep nothing while the feed cannot be read: every call reads the store.
      position = undefined;
      forgetAll();
      const now = Date.now();
      if (now - feedLoggedAt >= FEED_LOG_INTERVAL_MS) {
        feedLoggedAt = now;
        logger.error(
          "partner registry: the store's change feed failed, so partner clients are read from the store on every call until it answers",
          { error },
        );
      }
    }
  };
  /** Reads the feed, once at a time. */
  const follow = (): Promise<void> => {
    reading ??= readFeed().finally(() => {
      reading = undefined;
    });
    return reading;
  };

  let unsubscribe: (() => void) | undefined;
  const timers: ReturnType<typeof setInterval>[] = [];
  /** Runs `work` every `ms`, without holding the process open. */
  const every = (ms: number, work: () => void): void => {
    const timer = setInterval(work, ms);
    timer.unref?.();
    timers.push(timer);
  };
  if (
    store.capabilities.changeFeed === "push" &&
    store.subscribe !== undefined
  ) {
    unsubscribe = store.subscribe(
      () => void follow(),
      () => {
        position = undefined;
        forgetAll();
        void follow();
      },
    );
  } else {
    every(pollMs, () => void follow());
  }
  every(RECONCILE_MS, forgetAll);
  void follow();

  /**
   * Raises `partners.sealed-unreadable` on the engine while any secret is
   * unreadable: when one is found, and each minute after.
   */
  const raiseWarning = (): void => {
    if (reportWarning === undefined || unreadable.size === 0 || closed) return;
    let since = Infinity;
    for (const entry of unreadable.values())
      if (entry.since < since) since = entry.since;
    const count = unreadable.size;
    try {
      reportWarning.call(
        security,
        "partners.sealed-unreadable",
        `partner registry: ${count === 1 ? "1 sealed signing secret" : `${count} sealed signing secrets`} of partner clients ${count === 1 ? "does" : "do"} not open; calls signed with ${count === 1 ? "it" : "them"} are refused as signature-unknown-key until issued again (the registry's unreadable() lists them)`,
        Math.min(since, Date.now()),
      );
    } catch (error) {
      logger.error("partner registry: the engine refused the warning", {
        error,
      });
    }
  };

  every(WARNING_REPEAT_MS, () => raiseWarning());

  /** Logs a secret that did not open, once per client and key id. */
  const noteUnreadable = (
    clientId: string,
    keyId: string,
    error: SealedFailure,
  ): void => {
    const key = `${clientId}\u0000${keyId}`;
    if (unreadable.has(key)) return;
    const reason = error.reason === "unknown-key" ? "unknown-key" : "auth";
    unreadable.set(
      key,
      Object.freeze({
        clientId,
        keyId,
        reason,
        sealingKeyId: error.keyId,
        since: Date.now(),
      }),
    );
    logger.error(
      `partner registry: the sealed signing secret "${keyId}" of partner client "${clientId}" does not open (${reason}); calls signed with it are refused as signature-unknown-key until it is issued again`,
      {
        warning: "partners.sealed-unreadable",
        client: clientId,
        keyId,
        reason,
        sealingKeyId: error.keyId,
      },
    );
    raiseWarning();
  };

  /**
   * A body whose sealed fields did not open, read again as stored: each
   * HMAC signing secret becomes a credential that is never live (its
   * `notAfter` 0, random bytes that nobody holds), so a call signed with it
   * finds no key.
   */
  const withoutSecrets = (
    raw: StoredDoc,
    clientId: string,
    error: SealedFailure,
  ): StoredClient => {
    const body = bodyOf("partnerClient", raw);
    const signing = body.requestSigning;
    if (
      !isRecord(signing) ||
      signing.alg !== "hmac-sha256" ||
      !Array.isArray(signing.secrets)
    )
      throw error;
    const secrets = signing.secrets.map((entry) => {
      const keyId =
        isRecord(entry) && typeof entry.keyId === "string" ? entry.keyId : "";
      noteUnreadable(clientId, keyId, error);
      return {
        keyId,
        secret: crypto
          .getRandomValues(new Uint8Array(32))
          .toBase64({ alphabet: "base64url", omitPadding: true }),
        notAfter: 0,
      };
    });
    return { ...body, requestSigning: { ...signing, secrets } };
  };

  /** A stored body as a client: its secrets as bytes, the store's revision as its own. */
  const toClient = (body: StoredClient, revision: number): PartnerClient => {
    const {
      changedBy: _by,
      changeReason: _reason,
      keyIds: _keyIds,
      requestSigning: signing,
      ...fields
    } = body;
    if (signing.alg !== "hmac-sha256")
      return { ...fields, revision, requestSigning: signing };
    return {
      ...fields,
      revision,
      requestSigning: {
        ...signing,
        secrets: signing.secrets.map((entry) => ({
          ...entry,
          secret: Uint8Array.fromBase64(entry.secret, {
            alphabet: "base64url",
          }),
        })),
      },
    };
  };

  /** Forgets the unreadable secrets noted for `clientId`. */
  const forgetUnreadable = (clientId: string): void => {
    for (const [key, entry] of unreadable)
      if (entry.clientId === clientId) unreadable.delete(key);
  };

  /** Reads the client `clientId` from the store. */
  const read = async (clientId: string): Promise<PartnerClient | null> => {
    let stored: StoredDoc | undefined;
    let body: StoredClient;
    try {
      stored = await store.get("partnerClient", clientId);
      if (stored === undefined) return null;
      body = bodyOf("partnerClient", stored);
      forgetUnreadable(clientId);
    } catch (error) {
      if (!isUnreadable(error)) throw error;
      stored = await store.get("partnerClient", clientId, { open: false });
      if (stored === undefined) return null;
      body = withoutSecrets(stored, clientId, error);
    }
    return toClient(body, stored.revision);
  };

  /** Throws once closed. */
  const ensureOpen = (): void => {
    if (closed)
      throw new ConfigError("partnerRegistry(): the registry is closed");
  };

  const clients = async (
    clientId: string,
  ): Promise<PartnerClient | undefined> => {
    ensureOpen();
    if (typeof clientId !== "string" || clientId.length === 0) return undefined;
    if (position === undefined) {
      await follow();
      // The feed cannot be read: nothing kept can be trusted, so read it now.
      if (position === undefined) return (await read(clientId)) ?? undefined;
    }
    if (missing.has(clientId)) return undefined;
    let pending = cache.get(clientId);
    if (pending === undefined) {
      const started = read(clientId);
      pending = started;
      cache.set(clientId, started);
      started.then(
        (found) => {
          if (found !== null || cache.get(clientId) !== started) return;
          cache.delete(clientId);
          missing.add(clientId);
          if (missing.size > MISSING_MAX)
            missing.delete(missing.values().next().value!);
        },
        () => {
          if (cache.get(clientId) === started) cache.delete(clientId);
        },
      );
    }
    return (await pending) ?? undefined;
  };

  /** Reads the settings from the store. */
  const loadSettings = async (): Promise<PartnerSettings | null> => {
    const stored = await store.get("partnerSettings", PARTNER_SETTINGS_ID);
    if (stored === undefined) return null;
    const {
      changedBy: _by,
      changeReason: _reason,
      ...settings
    } = bodyOf("partnerSettings", stored);
    return settings;
  };

  const settings = async (): Promise<PartnerSettings | undefined> => {
    ensureOpen();
    if (position === undefined) await follow();
    if (position === undefined) return (await loadSettings()) ?? undefined;
    const loading = (settingsCache ??= loadSettings());
    loading.catch(() => {
      if (settingsCache === loading) settingsCache = undefined;
    });
    return (await loading) ?? undefined;
  };

  const put: PartnerRegistry["put"] = async (client, change) => {
    const id =
      isRecord(client) && typeof client.id === "string" ? client.id : "";
    const what = `put(${JSON.stringify(id)})`;
    checkChange(change, what);
    // The revision is the store's: the rest is checked with a stand-in.
    const issues = validatePartnerClient(
      { ...client, revision: 1 },
      Date.now(),
    );
    if (issues.length > 0) throw partnerClientError(client, issues);
    const before = await store.get("partnerClient", id, { open: false });
    if (
      before === undefined
        ? change.ifRevision !== null
        : before.revision !== change.ifRevision
    )
      return { ok: false, revision: before?.revision };
    // A key id names one kind of credential for good (RFC 9421 §7.3.6).
    const keyIds = isRecord(before?.doc) ? before.doc.keyIds : undefined;
    const history = new Map<string, CredentialKind>();
    if (isRecord(keyIds))
      for (const [keyId, kind] of Object.entries(keyIds))
        if (isOneOf(kind, CREDENTIAL_KINDS)) history.set(keyId, kind);
    for (const [keyId, kind] of credentialKinds(client)) {
      const was = history.get(keyId);
      if (was !== undefined && was !== kind)
        throw new ConfigError(
          `partnerRegistry(): ${what}: key id "${keyId}" was the id of ${was} of this client, and a key id names one kind of credential for good: give ${kind} a new key id`,
          { client: id, keyId },
        );
      history.delete(keyId);
      history.set(keyId, kind);
    }
    while (history.size > KEY_ID_HISTORY_MAX)
      history.delete(history.keys().next().value!);
    // When each credential was first stored, kept from the client's last save.
    const stamped = withRegistrations(
      client,
      registrationsOf(before?.doc),
      Date.now(),
    );
    const { revision: _revision, ...rest } = stamped;
    const signing = stamped.requestSigning;
    const stored: StoredClient = {
      ...rest,
      requestSigning:
        signing.alg === "hmac-sha256"
          ? {
              ...signing,
              secrets: signing.secrets.map((entry) => ({
                ...entry,
                secret: entry.secret.toBase64({
                  alphabet: "base64url",
                  omitPadding: true,
                }),
              })),
            }
          : signing,
      changedBy: change.by,
      changeReason: change.reason,
      keyIds: Object.fromEntries(history),
    };
    const result = await store.put(
      "partnerClient",
      id,
      stored,
      change.ifRevision,
    );
    if (!result.ok) return { ok: false, revision: result.conflict?.revision };
    cache.delete(id);
    missing.delete(id);
    return { ok: true, revision: result.revision };
  };

  const remove = async (
    clientId: string,
    ifRevision: number,
  ): Promise<boolean> => {
    const removed = await store.delete("partnerClient", clientId, ifRevision);
    if (removed) {
      cache.delete(clientId);
      forgetUnreadable(clientId);
    }
    return removed;
  };

  const putSettings = async (
    value: PartnerSettings,
    change: PartnerChange,
  ): Promise<PartnerWrite> => {
    checkChange(change, "putSettings()");
    checkSettings(value);
    const result = await store.put(
      "partnerSettings",
      PARTNER_SETTINGS_ID,
      { ...value, changedBy: change.by, changeReason: change.reason },
      change.ifRevision,
    );
    if (!result.ok) return { ok: false, revision: result.conflict?.revision };
    settingsCache = undefined;
    return { ok: true, revision: result.revision };
  };

  return Object.freeze({
    clients,
    settings,
    put,
    remove,
    putSettings,
    unreadable: () => Object.freeze([...unreadable.values()]),
    close: () => {
      if (closed) return;
      closed = true;
      unsubscribe?.();
      for (const timer of timers) clearInterval(timer);
      forgetAll();
    },
  });
}

/**
 * A credential list for a rotation: `next` added, the credentials that
 * already ended left out, and every other one given an end `overlapDays`
 * from `now` (1, 7 or 30), so the old and the new both work until then.
 * Revoking is leaving a credential out of the list.
 *
 * ```ts
 * const { secret, credential } = issueClientSecret();
 * const secrets = rotateCredentials(client.clientAuth.secrets, credential, 7);
 * await registry.put({ ...client, clientAuth: { method: "client_secret", secrets } }, change);
 * ```
 */
export function rotateCredentials<
  T extends { readonly keyId: string; readonly notAfter?: number },
>(
  credentials: readonly T[],
  next: T,
  overlapDays: 1 | 7 | 30,
  now: number = Date.now(),
): T[] {
  if (overlapDays !== 1 && overlapDays !== 7 && overlapDays !== 30)
    throw new ConfigError(
      "rotateCredentials(): overlapDays must be 1, 7 or 30",
    );
  if (credentials.some((entry) => entry.keyId === next.keyId))
    throw new ConfigError(
      `rotateCredentials(): key id "${next.keyId}" is already in the list: give the new credential a new key id`,
    );
  const end = now + overlapDays * 86_400_000;
  return [
    ...credentials
      .filter((entry) => entry.notAfter === undefined || entry.notAfter > now)
      .map((entry) =>
        entry.notAfter === undefined || entry.notAfter > end
          ? { ...entry, notAfter: end }
          : entry,
      ),
    next,
  ];
}
