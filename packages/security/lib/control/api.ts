/**
 * `createSecurityApi` (control-plane.md §4): the control plane's
 * management API, a @bunnery/common router to mount on the admin listener
 * (`secureAdmin`), never on a protected service's public one.
 */
import type { JsonObject, JsonValue } from "@bunnery/contract";
import type { Logger, RouterErrorMiddlewareHandler } from "@bunnery/common";
import {
  BunRouter,
  ConfigError,
  createLogger,
  isArray,
  ResponseValidationError,
  resolveLogger,
  ValidationError,
} from "@bunnery/common";
import { generateAsyncApi, generateOpenApi } from "@bunnery/common/lib/docs";
import type { SecurityApiOptions } from "./options";
import type { AuditCheckpoint } from "../store/types";
import type { AuditVerifyDto, CompiledBundleDto } from "./contract/types";
import { csrf } from "../http/csrf";
import { agentEventsRoute } from "./agentEvents";
import { ENCRYPTED_OPTION, resolveOptions } from "./options";
import { markDocument } from "./encrypted";
import { ControlPlane } from "./plane";
import { hostSessions, OperatorSessions, setSessions } from "./sessions";
import type { SecurityApiSessions } from "./sessions";
import { ApiProblem, clientErrorProblem, writtenObject } from "./problems";
import { isJsonObject } from "../policy/unchecked";
import { sendProblem } from "./route";
import { routes } from "./routes";
import { OperatorNames } from "./operatorNames";
import { addAgentEventsRoute, addAgentRoutes } from "./agentRoutes";
import { sha256Of } from "./artefacts";
import type { SecurityApiLive } from "./live/transports";
import { LiveHub } from "./live/hub";
import { Alerting } from "./alerts/alerting";
import { attachPartners } from "./partnerSettings";
import { setLiveHooks } from "./liveHooks";
import { createLive, isUpgrade, liveDocsRouter } from "./live/transports";

/** Two AsyncAPI documents as one: the second's channels, operations and components added to the first's. */
function mergeAsyncApi(first: JsonObject, second: JsonObject): JsonObject {
  const section = (doc: JsonObject, key: string): JsonObject => {
    const value = doc[key];
    return isJsonObject(value) ? value : {};
  };
  const components: Record<string, JsonValue> = {
    ...section(first, "components"),
  };
  for (const [key, value] of Object.entries(section(second, "components"))) {
    const have = components[key];
    components[key] = {
      ...(isJsonObject(have) ? have : {}),
      ...(isJsonObject(value) ? value : {}),
    };
  }
  return {
    ...first,
    channels: { ...section(first, "channels"), ...section(second, "channels") },
    operations: {
      ...section(first, "operations"),
      ...section(second, "operations"),
    },
    components,
  };
}

/** What {@link createSecurityApi} returns. */
export interface SecurityApi {
  /** The routes, to mount at {@link basePath}: `app.use(api.basePath, api.router)`. */
  readonly router: BunRouter;
  /** Where to mount it. */
  readonly basePath: string;
  /** The control plane's logic, for a host's own jobs (recompiling, reading). */
  readonly plane: ControlPlane;
  /** The OpenAPI 3.1 document of the routes. */
  readonly openapi: () => JsonObject;
  /**
   * Whether the break-glass account is configured: what a UI shows a
   * signed-out operator, who cannot read `/meta` (@bunnery/ui's `/security`).
   */
  readonly breakGlass: boolean;
  /** The AsyncAPI 3.0 document of the live stream: its SSE route and its WebSocket channel. */
  readonly asyncapi: () => JsonObject;
  /**
   * The live hub: `attach(adapter)` adds the WebSocket channel at
   * `<basePath>/live` (after the router is mounted; `secureAdmin` does it),
   * `publishBatch` and `publishBan` are the agent routes' hooks, `close()` ends every
   * live connection.
   */
  readonly live: SecurityApiLive;
  /** Alerting, when `alerts` is set: `evaluate()`, `test(channel)`, `deadLetters()`, `stats()`, `close()`. */
  readonly alerts: Alerting | undefined;
  /**
   * Recomputes the audit chain and checks every checkpoint, stored and
   * read back from the sinks; names the first entry where it broke (and
   * alerts `audit.verifyFailed`). Run it on a schedule.
   */
  readonly verifyAudit: () => Promise<AuditVerifyDto>;
  /**
   * Runs the bundle repair pass now (#847): recompiles each service bundle
   * left behind the heads of its policies, as a publish cut off before its
   * bundles leaves it, and re-signs one whose policy has not changed once
   * less than half of `bundleTtl` is left; audited as `bundle.repair`. The
   * API runs it at start and every `bundleRepair.interval` by itself unless
   * `bundleRepair: false`. The bundles compiled.
   */
  readonly repairBundles: () => Promise<readonly CompiledBundleDto[]>;
  /**
   * Runs the retention pass of the agents' automatic bans now: deletes
   * those that ended more than `bans.autoRetention` ago (30 days by
   * default), audited as `bans.purge` with the count; `0` with
   * `autoRetention: false`. The count.
   */
  readonly purgeAutoBans: () => Promise<number>;
  /** Stops what the API runs by itself (the bundle repair, ban retention and idle session passes, alerting). The store is the host's: never closed here. */
  readonly close: () => void;
  /**
   * The idle timeout for the host's own routes: refuse a locked or expired
   * session there as the management API does (`check`), and report the
   * activity people do there (`activity`). Answers `untracked` without the
   * `sessions` option.
   *
   * @example
   * ```ts
   * app.use(async (req, res, next) => {
   *   const session = await api.sessions.check(req, res);
   *   if (session.problem !== null) {
   *     res.status(401).json(session.problem);
   *     return;
   *   }
   *   next();
   * });
   * ```
   */
  readonly sessions: SecurityApiSessions;
  /** Signs and writes a checkpoint of the chain's head now; `null` when the chain is empty. */
  readonly checkpointAudit: () => Promise<AuditCheckpoint | null>;
  /**
   * Retention (a host's scheduled job, never a route): deletes audit
   * entries older than `before` (ms), only up to the latest checkpoint
   * older than it, so the oldest kept entry stays anchored. The purge is
   * itself audited. How many entries went.
   */
  readonly purgeAudit: (options: {
    readonly before: number;
  }) => Promise<number>;
  /**
   * Adds an artefact (an IP-intelligence database) to the configured
   * artefact store, for bundles to reference by its SHA-256 and agents to
   * fetch; its hash and size. Publishing it in a bundle is a later PR.
   * Throws a `ConfigError` without `agents.artefacts`, or past
   * `agents.maxArtefactBytes`.
   */
  readonly addArtefact: (
    bytes: Uint8Array,
  ) => Promise<{ readonly sha256: string; readonly size: number }>;
}

/**
 * The management API over `options.store`. Throws a `ConfigError` for a
 * missing `authenticate`, neither `authorize` nor `owners`, no step-up
 * hook without `approvals: "two-person"` or `allowWithoutStepUp`, a
 * missing or bad `signing` key, or a read-only store.
 *
 * ```ts
 * const api = createSecurityApi({
 *   store: sqliteStore({ path: "./security.sqlite" }),
 *   authenticate: (req) => sessions.operatorOf(req),
 *   owners: ["op_alice"],
 *   stepUp: { verify: (req, op) => mfa.freshFor(req, op), challenge: () => "/mfa" },
 *   signing: { keyId: "sk_2026_11", privateKey: process.env.BUNDLE_KEY! },
 * });
 * adminApp.use(api.basePath, api.router);
 * ```
 */
export function createSecurityApi(options: SecurityApiOptions): SecurityApi {
  const resolved = resolveOptions(options);
  const logger: Logger = resolveLogger(
    options.logger,
    createLogger({ name: "bun-security" }),
  );
  const plane = new ControlPlane(resolved, logger);
  if (resolved.partners !== undefined) attachPartners(plane, resolved.partners);
  const sessions = new OperatorSessions(plane, resolved);
  setSessions(plane, sessions);
  const router = new BunRouter();
  const guard =
    resolved.csrf === false
      ? undefined
      : csrf({ origins: resolved.csrf.origins, onlyWithCookies: true });
  if (options.agentEvents !== undefined && resolved.agents !== undefined) {
    throw new ConfigError(
      "createSecurityApi(): agents serves POST /agent/events on its own signed requests; leave agentEvents out",
    );
  }
  if (options.agentEvents !== undefined) {
    const agents = agentEventsRoute(
      resolved.store,
      options.agentEvents,
      resolved.now,
    );
    router.use("/agent/events", agents.guard);
    router.post("/agent/events", agents.handle);
  }
  // The agents' own routes first: agent authentication, never an operator's.
  if (resolved.agents !== undefined && plane.agents !== undefined) {
    const context = {
      plane,
      registry: plane.agents,
      options: resolved.agents,
      logger,
    };
    // PR-CP1's POST /agent/events on the agents' signed requests: the
    // header checks in a guard (before a deferred body is read), the
    // body's signature and its route in the handler.
    addAgentEventsRoute(router, context);
    addAgentRoutes(router, context);
  }
  const alerts =
    options.alerts === undefined
      ? undefined
      : new Alerting(plane, options.alerts);
  const hub = new LiveHub(plane, { now: resolved.now });
  const live = createLive(hub, resolved);
  // CP4's stored batches and bans, to the hub.
  setLiveHooks(plane, {
    publishBatch: (service, batch) => hub.publishBatch(service, batch),
    publishBan: (ban) => hub.publishBan(ban),
  });
  const liveDocs = liveDocsRouter();
  // A WebSocket upgrade to /live is the channel's, on the adapter: the
  // router passes it on untouched (the SSE route would answer it otherwise).
  router.use("/live", (req, _res, next) => {
    if (isUpgrade(req)) next("router");
    else next();
  });
  const names = new OperatorNames(resolved, logger);
  for (const spec of routes(resolved, hub, alerts, names))
    spec.add(router, resolved, plane, guard);

  /** The routes' OpenAPI document, with the operations `encrypted` names marked. */
  const openapiDocument = () => {
    const { document } = generateOpenApi(router, {
      title: resolved.docs.title,
      version: resolved.docs.version,
      servers: [{ url: resolved.basePath }],
    });
    if (resolved.encrypted !== undefined)
      markDocument(document, resolved.encrypted);
    return document;
  };
  const documents = {
    openapi: () => liftPolicyComponent(writtenObject(openapiDocument())),
    asyncapi: () =>
      mergeAsyncApi(
        writtenObject(
          generateAsyncApi(router, {
            title: resolved.docs.title,
            version: resolved.docs.version,
          }).document,
        ),
        writtenObject(
          generateAsyncApi(liveDocs, {
            title: resolved.docs.title,
            version: resolved.docs.version,
          }).document,
        ),
      ),
  };
  router.get("/openapi.json", (_req, res) => res.json(documents.openapi()));
  router.get("/asyncapi.json", (_req, res) => res.json(documents.asyncapi()));
  // Every route is registered: an operation `encrypted.paths` names must be
  // one of them, or its requests would be documented as plain.
  if (resolved.encrypted?.named === true) {
    openapiDocument();
    try {
      resolved.encrypted.check(
        ENCRYPTED_OPTION,
        (message, details) => new ConfigError(message, details),
      );
    } catch (error) {
      // Nothing is returned to close what was started: close it here.
      alerts?.close();
      throw error;
    }
  }

  router.use(((error, _req, res, _next) => {
    if (error instanceof ApiProblem) {
      sendProblem(res, error);
      return;
    }
    if (error instanceof ValidationError) {
      sendProblem(
        res,
        new ApiProblem(400, "invalid_request", "the request is not valid", {
          issues: error.issues.map((issue) => ({
            message: issue.message,
            path: [
              issue.target,
              ...(issue.path === undefined || issue.path === ""
                ? []
                : issue.path.split(".")),
            ],
          })),
        }),
      );
      return;
    }
    // A client error from outside the API's code: the host's deferred body
    // read refusing a body (413, 400, 415). The client's mistake, not ours.
    const clientProblem = clientErrorProblem(error);
    if (clientProblem !== undefined) {
      sendProblem(res, clientProblem);
      return;
    }
    if (error instanceof ResponseValidationError) {
      logger.error(
        "@bunnery/security api: an answer did not match its contract",
        {
          error,
        },
      );
    } else {
      logger.error("@bunnery/security api: a request failed", { error });
    }
    sendProblem(res, new ApiProblem(500, "internal", "the request failed"));
  }) satisfies RouterErrorMiddlewareHandler);

  // The bundle repair pass (#847): at start, then every interval; one pass
  // at a time; a failing pass is logged and the next one tries again.
  let repairing: Promise<void> | undefined;
  const repairOnce = async (): Promise<readonly CompiledBundleDto[]> => {
    const graceMs =
      resolved.bundleRepairMs === undefined
        ? undefined
        : Math.min(30_000, resolved.bundleRepairMs / 2);
    return await plane.repairBundles(graceMs === undefined ? {} : { graceMs });
  };
  const scheduled = (): void => {
    if (repairing !== undefined) return;
    repairing = repairOnce()
      .then((compiled) => {
        if (compiled.length > 0) {
          logger.warn(
            "@bunnery/security: bundles behind their policy heads were recompiled",
            { bundles: compiled },
          );
        }
      })
      .catch((error: unknown) => {
        logger.error("@bunnery/security: the bundle repair pass failed", {
          error,
        });
      })
      .finally(() => {
        repairing = undefined;
      });
  };
  let repairTimer: ReturnType<typeof setInterval> | undefined;
  if (resolved.bundleRepairMs !== undefined) {
    queueMicrotask(scheduled);
    repairTimer = setInterval(scheduled, resolved.bundleRepairMs);
    repairTimer.unref?.();
  }

  // The retention of the agents' automatic bans: once an hour and at
  // start, one pass at a time; a failing pass is logged, the next retries.
  const purgeOnce = async (): Promise<number> =>
    resolved.autoBanRetentionMs === undefined
      ? 0
      : await plane.purgeAutoBans(plane.now() - resolved.autoBanRetentionMs);
  let purging: Promise<number | void> | undefined;
  const purgeScheduled = (): void => {
    if (purging !== undefined) return;
    purging = purgeOnce()
      .catch((error: unknown) => {
        logger.error("@bunnery/security: the automatic-ban purge failed", {
          error,
        });
      })
      .finally(() => {
        purging = undefined;
      });
  };
  let purgeTimer: ReturnType<typeof setInterval> | undefined;
  if (resolved.autoBanRetentionMs !== undefined) {
    queueMicrotask(purgeScheduled);
    purgeTimer = setInterval(purgeScheduled, 3_600_000);
    purgeTimer.unref?.();
  }

  // The idle timeout: sessions past their time every 10 s, so a closed
  // laptop is signed out too, and old records once an hour.
  let sessionTimer: ReturnType<typeof setInterval> | undefined;
  if (resolved.sessions !== undefined) {
    let running = false;
    let passes = 0;
    sessionTimer = setInterval(() => {
      if (running) return;
      running = true;
      const purge = passes++ % 360 === 0;
      void sessions
        .sweep()
        .then(async () => {
          if (purge) await sessions.purge();
        })
        .catch((error: unknown) => {
          logger.error("@bunnery/security: the idle session pass failed", {
            error,
          });
        })
        .finally(() => {
          running = false;
        });
    }, 10_000);
    sessionTimer.unref?.();
  }

  return Object.freeze({
    router,
    basePath: resolved.basePath,
    repairBundles: repairOnce,
    purgeAutoBans: purgeOnce,
    close: () => {
      if (repairTimer !== undefined) clearInterval(repairTimer);
      repairTimer = undefined;
      if (purgeTimer !== undefined) clearInterval(purgeTimer);
      purgeTimer = undefined;
      if (sessionTimer !== undefined) clearInterval(sessionTimer);
      sessionTimer = undefined;
      alerts?.close();
    },
    breakGlass: resolved.breakGlass !== undefined,
    sessions: hostSessions(sessions, resolved),
    plane,
    live,
    alerts,
    ...documents,
    verifyAudit: async () => await plane.audit.verify(),
    addArtefact: async (bytes: Uint8Array) => {
      const store = resolved.agents?.artefacts;
      if (store === undefined) {
        throw new ConfigError(
          "addArtefact(): configure agents.artefacts first",
        );
      }
      if (
        !(bytes instanceof Uint8Array) ||
        bytes.byteLength > resolved.agents!.maxArtefactBytes
      ) {
        throw new ConfigError(
          `addArtefact(): an artefact is bytes, at most ${resolved.agents!.maxArtefactBytes}`,
        );
      }
      const sha256 = sha256Of(bytes);
      await store.put(sha256, bytes);
      return { sha256, size: bytes.byteLength };
    },
    checkpointAudit: async () => await plane.audit.checkpointNow(),
    purgeAudit: async ({ before }: { readonly before: number }) => {
      if (!Number.isSafeInteger(before) || before < 0) {
        throw new ConfigError("purgeAudit(): before must be a time in ms");
      }
      return await plane.audit.purge(before);
    },
  });
}

/** The OpenAPI component the policy's JSON Schema is published under. */
export const POLICY_COMPONENT = "SecurityPolicy";

/**
 * The document with every inline copy of the policy's JSON Schema (a node
 * titled {@link POLICY_COMPONENT}: the schemas embed it where a policy
 * appears) moved into one `components.schemas.SecurityPolicy`, each copy
 * replaced by a `$ref` to it.
 */
export function liftPolicyComponent(document: JsonObject): JsonObject {
  let body: JsonObject | undefined;
  const ref = { $ref: `#/components/schemas/${POLICY_COMPONENT}` };
  const walk = (node: JsonValue): JsonValue => {
    if (isArray(node)) return node.map(walk);
    if (!isJsonObject(node)) return node;
    if (node.title === POLICY_COMPONENT && node.type === "object") {
      body ??= node;
      return { ...ref };
    }
    const out: Record<string, JsonValue> = {};
    for (const [key, value] of Object.entries(node)) out[key] = walk(value);
    return out;
  };
  const lifted: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(document))
    lifted[key] = walk(value);
  if (body === undefined) return lifted;
  const components = isJsonObject(lifted.components) ? lifted.components : {};
  const schemas = isJsonObject(components.schemas) ? components.schemas : {};
  lifted.components = {
    ...components,
    schemas: Object.fromEntries(
      [...Object.entries(schemas), [POLICY_COMPONENT, body] as const].sort(
        ([a], [b]) => (a < b ? -1 : 1),
      ),
    ),
  };
  return lifted;
}
