/**
 * `createSecurityApi`'s options and their checks:
 * a store, the host's `authenticate`, `authorize` or deploy-time `owners`,
 * the step-up hook or approvals, the bundle signer, CSRF.
 */
import type { AlertingOptions } from "./alerts/alerting";
import type { PartnerRegistry } from "../partners/types";
import type { AgentEventsOptions } from "./agentEvents";
import type {
  BunRequest,
  BunResponse,
  Duration,
  LoggerLike,
} from "@bunnery/common";
import { ConfigError, toDurationMs } from "@bunnery/common";
import type { EncryptedOption } from "./encrypted";
import { EncryptedOperations } from "./encrypted";
import type { SecurityStoreDriver } from "../store/types";
import type { SecurityApiPermission } from "./contract/constants";
import type {
  PolicyScopeId,
  SecurityAlertDto,
  SessionPolicy,
  UnlockFactor,
} from "./contract/types";
import type { BundleSigner, ResolvedSigner } from "./signing";
import type { BreakGlassOptions } from "./audit/breakglass";
import type { AuditSigner, AuditSigning } from "./audit/keys";
import type { CheckpointSink } from "./audit/sinks";
import type { KeyObject } from "node:crypto";
import { createPublicKey } from "node:crypto";
import { DEFAULT_SECURITY_CSRF_HEADER } from "./contract/constants";
import { resolveSigner } from "./signing";
import { BreakGlass } from "./audit/breakglass";
import type { ArtefactStore } from "./artefacts";
import { directoryArtefacts } from "./artefacts";
import { Keyring } from "../sensitive/keys";
import type { KeyingSecrets } from "../sensitive/keys";
import { resolveAuditSigner } from "./audit/keys";

/** Who is calling, as the host's `authenticate` says. */
export interface Operator {
  /** Their stable id (the identity provider's subject). */
  readonly id: string;
  /** Their display name. */
  readonly name?: string;
  /** The host's session id, recorded in audit entries (never a secret: an id, not the cookie). */
  readonly sessionId?: string;
  /**
   * The person at the keyboard when it is not the operator: an admin
   * impersonating them, a support tool, delegated access. Permissions stay
   * the operator's; it is recorded on every audit entry and approval made
   * with the request, a decision is refused when it shares anyone with the
   * proposal's operator or real actor, and `onBehalfOf` says what such a
   * request may do.
   */
  readonly realActor?: {
    /** The real actor's stable id. */
    readonly id: string;
    /** Their display name. */
    readonly name?: string;
  };
}

/**
 * Operators' display names by id, for the UI to show who did something:
 * the ids asked (at most 100, each once), answered as a record of id to
 * name. An id left out has no name.
 */
export type OperatorNamesLookup = (
  ids: readonly string[],
) =>
  Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>;

/** {@link SecurityApiOptions.operatorNames} with its cache's settings. */
export interface OperatorNamesOptions {
  /** The lookup. */
  readonly lookup: OperatorNamesLookup;
  /** How long a name, or the lack of one, is kept: from `1s` to `24h`. Default `"5m"`. */
  readonly ttl?: Duration;
  /** How many ids the cache holds, the oldest dropped first: from 1 to 100,000. Default `1000`. */
  readonly max?: number;
}

/** What a permission is checked on: a scope. */
export interface PermissionTarget {
  /** The scope (`global`, `group:<id>`, `service:<id>`). */
  readonly scope: PolicyScopeId;
}

/** The host's step-up: a fresh second factor. */
export interface StepUpHook {
  /** Whether `operator` proved their second factor within the last few minutes on this request's session. */
  readonly verify: (
    req: BunRequest,
    operator: Operator,
  ) => boolean | Promise<boolean>;
  /** Where to send the operator to prove it (a URL), for the `401` the API answers. */
  readonly challenge: (req: BunRequest) => string;
}

/** The host's side of the idle timeout: @bunnery/security owns no sign-ins. */
export interface OperatorSessionsOptions {
  /**
   * Ends `operator`'s session (`operator.sessionId`) in the host's app, so
   * they are signed out of every page that shares it. `exchange` is the
   * request that found it expired, when there is one, for clearing cookies;
   * most are found without. One that throws, or takes over 10 s, is tried
   * again, five times in all; the API refuses the session meanwhile.
   */
  readonly end: (
    operator: Operator,
    exchange?: {
      /** The request. */
      readonly req: BunRequest;
      /** Its response. */
      readonly res: BunResponse;
    },
  ) => void | Promise<void>;
  /**
   * What `operator` can unlock a locked session with: `password`, `totp`
   * (a verified authenticator), both or neither. Needed, with `verify`, for
   * `onExpire: "lock"`; someone without what the setting asks for is signed
   * out instead of locked. One that throws, or takes over 10 s, signs them
   * out too.
   */
  readonly factors?: (
    operator: Operator,
  ) => readonly UnlockFactor[] | Promise<readonly UnlockFactor[]>;
  /**
   * Whether what `operator` gave unlocks their session, checked against
   * their existing session (no new one is made). `given` holds only what
   * the setting asks for; a code is passed here at most once, and five
   * wrong tries sign the person out. Needed, with `factors`, for
   * `onExpire: "lock"`.
   */
  readonly verify?: (
    req: BunRequest,
    operator: Operator,
    given: {
      /** The password, when asked for. */
      readonly password?: string;
      /** The authenticator's code, when asked for. */
      readonly code?: string;
    },
  ) => boolean | Promise<boolean>;
  /**
   * The longest an operator may be inactive, from `1m` to `24h`. With it the
   * timeout is on from the start at this length, and no admin can turn it
   * off or exceed it. Default none.
   */
  readonly maxIdle?: Duration;
  /**
   * The setting in force while no admin has saved one: any of its fields,
   * the rest from the default (off, `15m`, warned `1m` before, `logout`,
   * unlocked with the `password`). With {@link maxIdle} it is on and its
   * timeout defaults to `maxIdle`. Checked at start-up as a saved one is, so
   * `onExpire: "lock"` needs {@link factors} and {@link verify}. A setting an
   * admin saves (`PUT /session-policy`) replaces it, within `maxIdle`.
   * Default none: the default setting.
   */
  readonly policy?: Partial<SessionPolicy>;
}

/** The `encrypted` option's name in its refusals. */
export const ENCRYPTED_OPTION = "createSecurityApi(): encrypted";

/** Options for {@link createSecurityApi}. */
export interface SecurityApiOptions {
  /** The security store the API keeps its documents, versions and bundles in. */
  readonly store: SecurityStoreDriver;
  /** Who is calling: the host's SSO, login or trusted identity header; `null` for nobody. Required. */
  readonly authenticate: (
    req: BunRequest,
  ) => Operator | null | Promise<Operator | null>;
  /**
   * The host's own permission model: whether `operator` may use
   * `permission` on `target`. With it, the built-in roles are not used.
   */
  readonly authorize?: (
    operator: Operator,
    permission: SecurityApiPermission,
    target: PermissionTarget,
  ) => boolean | Promise<boolean>;
  /**
   * The built-in RBAC's first owners, by operator id: bound `owner` on
   * `global` from configuration, never from the store, so the first role
   * binding has someone to make it. Required without `authorize`.
   */
  readonly owners?: readonly string[];
  /**
   * Operators' display names, so the UI can show who did something by name
   * (`POST /operators/lookup`): a lookup of ids to names, or `{ lookup,
   * ttl, max }`. Asked once per lookup for the ids its cache does not
   * hold. Names are shown, never stored with or hashed into the audit
   * chain. Unset: only the caller is named, by `authenticate`.
   */
  readonly operatorNames?: OperatorNamesLookup | OperatorNamesOptions;
  /** The host's step-up; without it, `approvals: "two-person"` or `allowWithoutStepUp`. */
  readonly stepUp?: StepUpHook;
  /** Run without a step-up hook or approvals: destructive changes need nothing more. Default `false`. */
  readonly allowWithoutStepUp?: boolean;
  /** `two-person`: a dangerous change waits for a second operator. Default `off`. */
  readonly approvals?: "off" | "two-person";
  /**
   * How the host ends a session, which the idle timeout needs (off until an
   * admin turns it on, or `maxIdle` does): an operator inactive too long is
   * signed out.
   */
  readonly sessions?: OperatorSessionsOptions;
  /** How long an approval waits before it expires. Default `"24h"`. */
  readonly approvalTtl?: Duration;
  /**
   * What an operator with a `realActor` (someone acting on their behalf)
   * may do: `"allow"` everything the operator may, under the two-person
   * check (a decision is refused when the proposal's and the decider's
   * operators and real actors overlap); `"read-only"` reads only, every
   * change answered `403 acting_on_behalf`; `"refuse"` nothing, every
   * request answered `403 acting_on_behalf`. Default `"allow"`.
   */
  readonly onBehalfOf?: "allow" | "read-only" | "refuse";
  /** The bundle signer: an Ed25519 key, or a KMS hook. Required. */
  readonly signing: BundleSigner;
  /**
   * How long a bundle is valid before an EP warns. Default `"7d"`. The
   * bundle repair pass re-signs a bundle whose policy has not changed once
   * less than half of this is left, so it does not expire while the pass
   * runs.
   */
  readonly bundleTtl?: Duration;
  /** The audit log. Required. */
  readonly audit: {
    /** The audit key, distinct from the bundle key: `{ keyId, privateKey }` or `{ keyId, sign, publicKey }`. */
    readonly signing: AuditSigning;
    /** Where every checkpoint is also written; at least one unless `allowNoExternalCheckpoints`. */
    readonly sinks?: readonly CheckpointSink[];
    /** Run with no external sink (development, tests); `verify` then says none is configured. Default `false`. */
    readonly allowNoExternalCheckpoints?: boolean;
    /** A checkpoint every this many entries. Default 1,000. */
    readonly checkpointEvery?: number;
    /** A checkpoint when the last is older than this. Default `"1h"`. */
    readonly checkpointInterval?: Duration;
    /** Retired audit keys' public halves (PEM), by key id, still accepted on their checkpoints. */
    readonly previousKeys?: Readonly<Record<string, string | KeyObject>>;
  };
  /** The break-glass account, opt-in: a password hash and a TOTP secret from the environment. */
  readonly breakGlass?: BreakGlassOptions;
  /** Called with each alert (break-glass login, a broken chain, an emergency, a failing sink), beside the alert channels. */
  readonly onAlert?: (alert: SecurityAlertDto) => void;
  /**
   * The agent routes (`/agent/*`): agents'
   * keys, signed bundles and bans, artefacts, heartbeats and the nudge.
   * Absent, no agent route is served.
   */
  readonly agents?: SecurityApiAgentsOptions;
  /**
   * Bans. `secret` is the fleet's keying secret (the
   * services' `createSecurity({ secret })`): an API-key ban's subject is
   * stored and sent as `HMAC(secret, "apiKey|" + id)` and a user ban's as
   * `HMAC(secret, "user|" + id)`, as the engines key them, never the id.
   * Required unless `apiKeys: false` and `users: false` (only address
   * bans).
   */
  readonly bans?: {
    /**
     * The fleet's keying secret, at least 32 bytes, from the environment:
     * the same value as the services' `createSecurity({ secret })`. During
     * a rotation, a list with the new secret first (`[current, previous]`):
     * bans and account list entries are keyed under the first, and a test
     * of a request matches the bans keyed under any of them. Each entry is
     * at least 32 bytes, and none repeats.
     */
    readonly secret?: string | Uint8Array | readonly (string | Uint8Array)[];
    /** Whether API-key bans are taken. Default `true` (and then `secret` is required). */
    readonly apiKeys?: boolean;
    /** Whether user bans are taken. Default `true` (and then `secret` is required). */
    readonly users?: boolean;
    /**
     * How long the automatic bans the agents report are kept after they
     * end (lifted, or expired), purged by a pass once an hour and at
     * start, its count audited. Default `"30d"`; `false` keeps them (the
     * host then runs `purgeAutoBans()` itself).
     */
    readonly autoRetention?: Duration | false;
  };
  /**
   * The bundle repair pass (#847): how often it runs, and at start, to
   * recompile a service bundle left behind its policy heads (a publish cut
   * off before its bundles). Default `"1m"`; `false` turns it off (the host
   * then runs `repairBundles()` itself, more often than half of
   * `bundleTtl`). A head that moved within half the interval (at most 30 s)
   * is left to its publish. The same pass renews a bundle with less than
   * half of `bundleTtl` left.
   */
  readonly bundleRepair?: { readonly interval?: Duration } | false;
  /** Where the API is mounted. Default `/security/api`. */
  readonly basePath?: string;
  /**
   * Marks operations of the API's own OpenAPI document (`openapi()`, `GET
   * /openapi.json`) as encrypted, with the `x-bunnery-encryption` extension
   * `encryptedRoute()` from `@bunnery/encryption/http` writes on the routes
   * it covers. Set it when that `encryptedRoute()` sits in front of the API
   * at the app level (`app.use(api.basePath, encryptedRoute(…))` before
   * `app.use(api.basePath, api.router)`), which the API's own document
   * cannot see: a docs viewer reading `/openapi.json` (`docsUi()`,
   * `docsRouter()`) then encrypts the try-it requests of the marked
   * operations, and `bun-client generate` gives them `encrypted: true`.
   *
   * - `true`: every operation.
   * - `{ paths }`: only those named, relative to `basePath` and as the
   *   document writes them: `"/bans"` (every operation of that path) or
   *   `"POST /bans"` (one operation, the method in any case), parameters
   *   in braces (`"/bans/{id}"`). An empty list, or a path or operation the
   *   document does not have, throws `ConfigError`.
   *
   * It changes only the document: the decryption stays the app's
   * `encryptedRoute()`. Default: no operation is marked.
   */
  readonly encrypted?: EncryptedOption;
  /**
   * The CSRF check on mutations: the header they must carry, and origins
   * trusted besides the API's own; `false` turns it off (an API used only
   * by non-browser clients). Default on, header `x-bun-security-csrf`.
   */
  readonly csrf?:
    | {
        /** The header a mutation must carry (any value). Default {@link DEFAULT_SECURITY_CSRF_HEADER}. */
        readonly header?: string;
        /** Origins trusted to send cross-site mutations. Default none. */
        readonly origins?: readonly string[];
      }
    | false;
  /** Title and version of the OpenAPI and AsyncAPI documents. */
  readonly docs?: {
    /** The documents' title. Default `bun-security management API`. */
    readonly title?: string;
    /** The documents' version. Default the protocol version. */
    readonly version?: string;
  };
  /**
   * `POST /agent/events`, where agents post their event batches:
   * how an agent is authenticated (its signed requests), and its rate
   * limit. Absent: no such route. Needs a store with analytics.
   */
  readonly agentEvents?: AgentEventsOptions;
  /**
   * Alerting: the rules and channels kept in the
   * store, evaluated every minute and delivered with rate limits, digests
   * and retries; the control plane's own alerts routed to the channels that
   * receive them. Absent: no alerting (the host's `onAlert` still hears
   * every control-plane alert).
   */
  readonly alerts?: AlertingOptions;
  /**
   * The partner clients and gateway settings to manage under `/partners/*`:
   * the app's `partnerRegistry({ store })` over this API's store. Absent:
   * no `/partners/*` routes.
   */
  readonly partners?: PartnerRegistry;
  /** Where errors are logged. Default a console logger named `bun-security`. */
  readonly logger?: LoggerLike;
  /** The clock, epoch milliseconds. Default `Date.now`. */
  readonly now?: () => number;
}

/** Checks `partners`: a registry, as `partnerRegistry()` makes. */
function resolvePartners(
  partners: PartnerRegistry | undefined,
): PartnerRegistry | undefined {
  if (partners === undefined) return undefined;
  if (
    typeof partners !== "object" ||
    partners === null ||
    typeof partners.clients !== "function" ||
    typeof partners.put !== "function" ||
    typeof partners.remove !== "function" ||
    typeof partners.putSettings !== "function" ||
    typeof partners.unreadable !== "function"
  ) {
    throw new ConfigError(
      "createSecurityApi(): partners must be the registry partnerRegistry({ store }) made",
    );
  }
  return partners;
}

/** The options, checked and defaulted. */
export interface ResolvedSecurityApiOptions {
  /** As given. */
  readonly store: SecurityStoreDriver;
  /** As given. */
  readonly authenticate: SecurityApiOptions["authenticate"];
  /** As given. */
  readonly authorize: SecurityApiOptions["authorize"];
  /** The owners, as a set. */
  readonly owners: ReadonlySet<string>;
  /** `operatorNames`, checked: the lookup, how long a name is kept (ms) and how many; `undefined` when unset. */
  readonly operatorNames:
    | {
        /** The lookup. */
        readonly lookup: OperatorNamesLookup;
        /** How long a name is kept, ms. */
        readonly ttlMs: number;
        /** How many ids the cache holds. */
        readonly max: number;
      }
    | undefined;
  /** As given. */
  readonly stepUp: StepUpHook | undefined;
  /** How step-up-guarded actions are guarded. */
  readonly guard: "hook" | "approvals" | "none";
  /** The approvals mode. */
  readonly approvals: "off" | "two-person";
  /** In milliseconds. */
  readonly approvalTtlMs: number;
  /** How the host ends a session, and the idle timeout's ceiling in milliseconds; `undefined` without. */
  readonly sessions:
    | {
        /** As given. */
        readonly end: OperatorSessionsOptions["end"];
        /** As given; `undefined` without. */
        readonly factors: OperatorSessionsOptions["factors"];
        /** As given; `undefined` without. */
        readonly verify: OperatorSessionsOptions["verify"];
        /** In milliseconds. */
        readonly maxIdleMs: number | undefined;
        /** As given; `undefined` without. Checked when the sessions are made. */
        readonly policy: Partial<SessionPolicy> | undefined;
      }
    | undefined;
  /** What an operator with a `realActor` may do. */
  readonly onBehalfOf: "allow" | "read-only" | "refuse";
  /** As given; `undefined` without. */
  readonly partners: PartnerRegistry | undefined;
  /** The signer. */
  readonly signer: ResolvedSigner;
  /** In milliseconds. */
  readonly bundleTtlMs: number;
  /** The bundle repair pass's interval, ms; `undefined` when off. */
  readonly bundleRepairMs: number | undefined;
  /** How long ended automatic bans are kept, ms; `undefined`: no purge pass. */
  readonly autoBanRetentionMs: number | undefined;
  /** The audit log's settings, resolved. */
  readonly audit: {
    /** The audit key. */
    readonly signer: AuditSigner;
    /** The sinks. */
    readonly sinks: readonly CheckpointSink[];
    /** A checkpoint every this many entries. */
    readonly checkpointEvery: number;
    /** A checkpoint when the last is older than this, ms. */
    readonly checkpointIntervalMs: number;
    /** Retired keys, by id. */
    readonly previousKeys: ReadonlyMap<string, KeyObject>;
  };
  /** The break-glass account, when configured. */
  readonly breakGlass: BreakGlass | undefined;
  /** Raises an alert (logged as well). */
  readonly onAlert: (alert: SecurityAlertDto) => void;
  /** The agent routes' settings, resolved; `undefined` without agents. */
  readonly agents: ResolvedAgentsOptions | undefined;
  /** Keys API-key and user ban subjects as the engines do; `undefined` when both are off. */
  readonly banKeys: Keyring | undefined;
  /** The fleet's keying secret (`bans.secret`), for the throwaway engines of a test or an estimate; `undefined` without one. */
  readonly fleetSecret: KeyingSecrets | undefined;
  /** Which keyed ban subjects are taken (`bans.apiKeys`, `bans.users`). */
  readonly banKinds: { readonly apiKey: boolean; readonly user: boolean };
  /** Normalised: a leading slash, no trailing one. */
  readonly basePath: string;
  /** Which operations the document marks encrypted, or `undefined` for none. */
  readonly encrypted: EncryptedOperations | undefined;
  /** The CSRF settings, or `false`. */
  readonly csrf:
    { readonly header: string; readonly origins: readonly string[] } | false;
  /** The documents' title and version. */
  readonly docs: { readonly title: string; readonly version: string };
  /** The clock. */
  readonly now: () => number;
}

/** A header name. */
const HEADER = /^[\w!#$%&'*+.^`|~-]+$/;

/** `sessions`, checked. */
function resolveSessions(
  sessions: OperatorSessionsOptions | undefined,
): ResolvedSecurityApiOptions["sessions"] {
  if (sessions === undefined) return undefined;
  for (const name of ["end", "factors", "verify"] as const) {
    const given = sessions[name];
    if (typeof given === "function") continue;
    if (name === "end" || given !== undefined) {
      throw new ConfigError(
        `createSecurityApi(): sessions.${name} must be a function`,
      );
    }
  }
  const { factors, verify } = sessions;
  if ((factors === undefined) !== (verify === undefined)) {
    throw new ConfigError(
      "createSecurityApi(): sessions.factors and sessions.verify go together: locking a session needs both",
    );
  }
  const maxIdleMs =
    sessions.maxIdle === undefined
      ? undefined
      : toDurationMs(sessions.maxIdle, "createSecurityApi(): sessions.maxIdle");
  if (
    maxIdleMs !== undefined &&
    (maxIdleMs < 60_000 || maxIdleMs > 86_400_000)
  ) {
    throw new ConfigError(
      "createSecurityApi(): sessions.maxIdle must be from 1m to 24h",
      { maxIdle: sessions.maxIdle },
    );
  }
  return Object.freeze({
    end: (operator, exchange) => sessions.end(operator, exchange),
    factors:
      factors === undefined ? undefined : (operator) => factors(operator),
    verify:
      verify === undefined
        ? undefined
        : (req, operator, given) => verify(req, operator, given),
    maxIdleMs,
    policy: policyOf(sessions.policy),
  });
}

/** `sessions.policy`'s shape: an object, or nothing (its fields are checked with the setting). */
function policyOf(
  policy: Partial<SessionPolicy> | undefined,
): Partial<SessionPolicy> | undefined {
  if (policy === undefined) return undefined;
  if (typeof policy !== "object" || policy === null || Array.isArray(policy)) {
    throw new ConfigError(
      "createSecurityApi(): sessions.policy must be an object: the idle timeout's setting",
    );
  }
  return Object.freeze({ ...policy });
}

/** Checks `options`; throws a `ConfigError` naming the first problem. */
export function resolveOptions(
  options: SecurityApiOptions,
): ResolvedSecurityApiOptions {
  if (typeof options !== "object" || options === null) {
    throw new ConfigError("createSecurityApi(): options are required");
  }
  if (
    typeof options.store !== "object" ||
    options.store === null ||
    typeof options.store.get !== "function"
  ) {
    throw new ConfigError(
      "createSecurityApi(): store is required: a security store (memoryStore(), sqliteStore())",
    );
  }
  if (options.store.capabilities.readOnly) {
    throw new ConfigError(
      `createSecurityApi(): the store "${options.store.name}" is read-only; the management API writes`,
    );
  }
  if (typeof options.authenticate !== "function") {
    throw new ConfigError(
      "createSecurityApi(): authenticate is required: @bunnery/security does not own identities",
    );
  }
  if (
    options.authorize !== undefined &&
    typeof options.authorize !== "function"
  ) {
    throw new ConfigError("createSecurityApi(): authorize must be a function");
  }
  const owners = options.owners ?? [];
  if (
    !Array.isArray(owners) ||
    owners.some((owner) => typeof owner !== "string" || owner === "")
  ) {
    throw new ConfigError(
      "createSecurityApi(): owners must be a list of operator ids",
    );
  }
  if (options.authorize === undefined && owners.length === 0) {
    throw new ConfigError(
      "createSecurityApi(): with the built-in roles, owners must name at least one operator id (the first owner is configured, never the first caller); or pass authorize",
    );
  }
  if (options.stepUp !== undefined) {
    if (
      typeof options.stepUp.verify !== "function" ||
      typeof options.stepUp.challenge !== "function"
    ) {
      throw new ConfigError(
        "createSecurityApi(): stepUp needs verify(req, operator) and challenge(req)",
      );
    }
  }
  const approvals = options.approvals ?? "off";
  if (approvals !== "off" && approvals !== "two-person") {
    throw new ConfigError(
      'createSecurityApi(): approvals must be "off" or "two-person"',
      { approvals },
    );
  }
  const guard =
    options.stepUp !== undefined
      ? "hook"
      : approvals === "two-person"
        ? "approvals"
        : "none";
  if (guard === "none" && options.allowWithoutStepUp !== true) {
    throw new ConfigError(
      'createSecurityApi(): destructive changes need a step-up hook (stepUp), or approvals: "two-person"; allowWithoutStepUp: true runs without either',
    );
  }
  const onBehalfOf = options.onBehalfOf ?? "allow";
  if (
    onBehalfOf !== "allow" &&
    onBehalfOf !== "read-only" &&
    onBehalfOf !== "refuse"
  ) {
    throw new ConfigError(
      'createSecurityApi(): onBehalfOf must be "allow", "read-only" or "refuse"',
      { onBehalfOf },
    );
  }
  const basePath = `/${(options.basePath ?? "/security/api").replaceAll(/^\/+|\/+$/g, "")}`;
  if (basePath === "/") {
    throw new ConfigError("createSecurityApi(): basePath must not be the root");
  }
  let csrf: ResolvedSecurityApiOptions["csrf"] = false;
  if (options.csrf !== false) {
    const header = (
      options.csrf?.header ?? DEFAULT_SECURITY_CSRF_HEADER
    ).toLowerCase();
    if (!HEADER.test(header)) {
      throw new ConfigError(
        "createSecurityApi(): csrf.header is not a header name",
        { header },
      );
    }
    csrf = { header, origins: [...(options.csrf?.origins ?? [])] };
  }
  const signer = resolveSigner(options.signing);
  const now = options.now ?? Date.now;
  return {
    store: options.store,
    authenticate: options.authenticate,
    authorize: options.authorize,
    owners: new Set(owners),
    operatorNames: resolveOperatorNames(options.operatorNames),
    stepUp: options.stepUp,
    guard,
    approvals,
    onBehalfOf,
    partners: resolvePartners(options.partners),
    sessions: resolveSessions(options.sessions),
    approvalTtlMs: toDurationMs(
      options.approvalTtl ?? "24h",
      "createSecurityApi(): approvalTtl",
    ),
    signer,
    bundleTtlMs: toDurationMs(
      options.bundleTtl ?? "7d",
      "createSecurityApi(): bundleTtl",
    ),
    bundleRepairMs: resolveBundleRepair(options.bundleRepair),
    autoBanRetentionMs: resolveAutoRetention(options.bans?.autoRetention),
    basePath,
    encrypted: EncryptedOperations.parse(
      options.encrypted,
      basePath,
      ENCRYPTED_OPTION,
      (message, details) => new ConfigError(message, details),
    ),
    csrf,
    docs: {
      title: options.docs?.title ?? "@bunnery/security management API",
      version: options.docs?.version ?? "1",
    },
    now,
    audit: resolveAudit(options.audit, signer),
    breakGlass:
      options.breakGlass === undefined
        ? undefined
        : new BreakGlass(options.breakGlass, options.store, now),
    onAlert: options.onAlert ?? (() => {}),
    agents: resolveAgents(options.agents, options.store),
    banKeys: resolveBanKeys(options.bans),
    fleetSecret: options.bans?.secret,
    banKinds: Object.freeze({
      apiKey: options.bans?.apiKeys !== false,
      user: options.bans?.users !== false,
    }),
  };
}

/** `operatorNames`, checked. */
function resolveOperatorNames(
  given: SecurityApiOptions["operatorNames"],
): ResolvedSecurityApiOptions["operatorNames"] {
  if (given === undefined) return undefined;
  const settings: Partial<OperatorNamesOptions> =
    typeof given === "function"
      ? { lookup: given }
      : typeof given === "object" && given !== null
        ? given
        : {};
  const { lookup } = settings;
  if (typeof lookup !== "function") {
    throw new ConfigError(
      "createSecurityApi(): operatorNames must be a function of operator ids, or { lookup, ttl, max }",
    );
  }
  const ttlMs = toDurationMs(
    settings.ttl ?? "5m",
    "createSecurityApi(): operatorNames.ttl",
  );
  if (ttlMs < 1_000 || ttlMs > 86_400_000) {
    throw new ConfigError(
      "createSecurityApi(): operatorNames.ttl must be from 1s to 24h",
      { ttl: settings.ttl },
    );
  }
  const max = settings.max ?? 1_000;
  if (!Number.isInteger(max) || max < 1 || max > 100_000) {
    throw new ConfigError(
      "createSecurityApi(): operatorNames.max must be an integer from 1 to 100000",
      { max },
    );
  }
  return Object.freeze({
    lookup: (ids: readonly string[]) => lookup(ids),
    ttlMs,
    max,
  });
}

/** The bundle repair pass's interval in ms (1 s to 1 h), or `undefined` when off. */
function resolveAutoRetention(
  retention: Duration | false | undefined,
): number | undefined {
  if (retention === false) return undefined;
  const ms = toDurationMs(
    retention ?? "30d",
    "createSecurityApi(): bans.autoRetention",
  );
  if (ms < 3_600_000) {
    throw new ConfigError(
      `createSecurityApi(): bans.autoRetention must be at least 1 h; got ${ms} ms`,
    );
  }
  return ms;
}

/** The bundle repair pass's interval, ms; `undefined` when off. */
function resolveBundleRepair(
  repair: SecurityApiOptions["bundleRepair"],
): number | undefined {
  if (repair === false) return undefined;
  if (repair !== undefined && (typeof repair !== "object" || repair === null)) {
    throw new ConfigError(
      "createSecurityApi(): bundleRepair is an object ({ interval }) or false",
    );
  }
  const ms = toDurationMs(
    repair?.interval ?? "1m",
    "createSecurityApi(): bundleRepair.interval",
  );
  if (ms < 1_000 || ms > 3_600_000) {
    throw new ConfigError(
      `createSecurityApi(): bundleRepair.interval must be from 1 s to 1 h; got ${ms} ms`,
    );
  }
  return ms;
}

/** The ban subjects' keyring: required while API-key or user bans are on. */
function resolveBanKeys(bans: SecurityApiOptions["bans"]): Keyring | undefined {
  const off = bans?.apiKeys === false && bans.users === false;
  if (bans?.secret === undefined) {
    if (off) return undefined;
    throw new ConfigError(
      "createSecurityApi(): bans.secret is required: the fleet's keying secret (createSecurity's secret), so an API-key or user ban is stored as its HMAC, never the id; or bans: { apiKeys: false, users: false } to take address bans only",
    );
  }
  // Checked even with both kinds off: a test of a request and an impact
  // estimate key their throwaway engines' accounts with it.
  let keys: Keyring;
  try {
    keys = new Keyring(bans.secret);
  } catch (error) {
    throw new ConfigError(
      `createSecurityApi(): bans.secret: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return off ? undefined : keys;
}

/** Checks the agents' options. */
function resolveAgents(
  agents: SecurityApiAgentsOptions | undefined,
  store: SecurityStoreDriver,
): ResolvedAgentsOptions | undefined {
  if (agents === undefined) return undefined;
  if (typeof agents !== "object" || agents === null) {
    throw new ConfigError("createSecurityApi(): agents must be an object");
  }
  if (
    store.capabilities.durable !== true &&
    agents.allowEphemeralStore !== true
  ) {
    throw new ConfigError(
      `createSecurityApi(): agents need a durable store (agent keys, nonces and bans must outlive a restart); the store "${store.name}" is not (allowEphemeralStore: true for tests)`,
    );
  }
  const whole = (
    value: number | undefined,
    fallback: number,
    what: string,
  ): number => {
    const out = value ?? fallback;
    if (!Number.isSafeInteger(out) || out < 1) {
      throw new ConfigError(
        `createSecurityApi(): agents.${what} must be a positive whole number`,
      );
    }
    return out;
  };
  let artefacts: ArtefactStore | undefined;
  if (agents.artefacts !== undefined) {
    const given = agents.artefacts;
    if ("dir" in given && typeof given.dir === "string")
      artefacts = directoryArtefacts(given.dir);
    else if (
      "get" in given &&
      typeof given.get === "function" &&
      typeof given.put === "function"
    ) {
      artefacts = given;
    } else {
      throw new ConfigError(
        "createSecurityApi(): agents.artefacts must be { dir } or { get, put }",
      );
    }
  }
  return {
    rateLimit: whole(agents.rateLimit, 600, "rateLimit"),
    heartbeatIntervalMs: toDurationMs(
      agents.heartbeatInterval ?? "30s",
      "createSecurityApi(): agents.heartbeatInterval",
    ),
    rotationGraceMs: toDurationMs(
      agents.rotationGrace ?? "24h",
      "createSecurityApi(): agents.rotationGrace",
    ),
    artefacts,
    maxArtefactBytes: whole(
      agents.maxArtefactBytes,
      128 * 1024 * 1024,
      "maxArtefactBytes",
    ),
    maxBodyBytes: whole(agents.maxBodyBytes, 1024 * 1024, "maxBodyBytes"),
  };
}

/** `createSecurityApi`'s agent options. */
export interface SecurityApiAgentsOptions {
  /** Serve agents over a store that does not survive a restart (tests). Default `false`. */
  readonly allowEphemeralStore?: boolean;
  /** Signed requests a minute per agent before `429`. Default 600. */
  readonly rateLimit?: number;
  /** How often agents beat; an agent is `late` after 3 missed and `offline` after 10. Default `"30s"`. */
  readonly heartbeatInterval?: Duration;
  /** How long a rotated-out secret is still accepted, unless the agent uses the new one first. Default `"24h"`. */
  readonly rotationGrace?: Duration;
  /** Where artefacts are kept: a content-addressed directory (`{ dir }`) or `{ get, put }`. Absent, none are served. */
  readonly artefacts?: { readonly dir: string } | ArtefactStore;
  /** The largest artefact served or added, bytes. Default 128 MiB. */
  readonly maxArtefactBytes?: number;
  /** The largest request body an agent route reads, bytes. Default 1 MiB. */
  readonly maxBodyBytes?: number;
}

/** The agents' options, resolved. */
export interface ResolvedAgentsOptions {
  /** Requests a minute per agent. */
  readonly rateLimit: number;
  /** The heartbeat interval, ms. */
  readonly heartbeatIntervalMs: number;
  /** The rotation grace, ms. */
  readonly rotationGraceMs: number;
  /** The artefact store, when configured. */
  readonly artefacts: ArtefactStore | undefined;
  /** The largest artefact, bytes. */
  readonly maxArtefactBytes: number;
  /** The largest request body, bytes. */
  readonly maxBodyBytes: number;
}

/** Checks the audit options. */
function resolveAudit(
  audit: SecurityApiOptions["audit"] | undefined,
  bundle: ResolvedSigner,
): ResolvedSecurityApiOptions["audit"] {
  if (typeof audit !== "object" || audit === null) {
    throw new ConfigError(
      "createSecurityApi(): audit is required: { signing, sinks }; the control plane never runs unaudited",
    );
  }
  const signer = resolveAuditSigner(audit.signing, bundle);
  const sinks = [...(audit.sinks ?? [])];
  for (const sink of sinks) {
    if (typeof sink?.write !== "function" || typeof sink.name !== "string") {
      throw new ConfigError(
        "createSecurityApi(): audit.sinks holds something that is not a checkpoint sink",
      );
    }
  }
  if (sinks.length === 0 && audit.allowNoExternalCheckpoints !== true) {
    throw new ConfigError(
      "createSecurityApi(): audit.sinks needs at least one external checkpoint sink (fileCheckpointSink, webhookCheckpointSink, callbackCheckpointSink); allowNoExternalCheckpoints: true runs without",
    );
  }
  const every = audit.checkpointEvery ?? 1_000;
  if (!Number.isSafeInteger(every) || every < 1) {
    throw new ConfigError(
      "createSecurityApi(): audit.checkpointEvery must be a positive whole number",
    );
  }
  const previousKeys = new Map<string, KeyObject>();
  for (const [keyId, key] of Object.entries(audit.previousKeys ?? {})) {
    previousKeys.set(
      keyId,
      typeof key === "string" ? createPublicKey(key) : key,
    );
  }
  return {
    signer,
    sinks,
    checkpointEvery: every,
    checkpointIntervalMs: toDurationMs(
      audit.checkpointInterval ?? "1h",
      "createSecurityApi(): audit.checkpointInterval",
    ),
    previousKeys,
  };
}
