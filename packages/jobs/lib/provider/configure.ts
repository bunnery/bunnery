import type { StandardSchemaV1 } from "@bunnery/common";
import type { ProviderSetupContext } from "./context";
import type { ExecuteFacet, TransportCapabilities } from "./execute";
import type {
  ComputeProviderDefinition,
  ConfiguredProvider,
  ProviderApiVersions,
  ProviderCheck,
  ProviderIdentity,
  SummonCapabilities,
  SummonFacet,
} from "./define";
import type { ProviderReadiness, RegisteredProvider } from "./registry";
import { JOBS_VERSION } from "../shared/constants";
import { ConfigError } from "../shared/errors";
import type { LogValue } from "../shared/logger";
import { createJobsLogger } from "../shared/logger";
import { providerCallContext } from "./context";
import { CONFIGURED_PROVIDER } from "./define";
import { checkExecuteFacet } from "./execute";
import {
  encodedForms,
  MIN_SECRET_LENGTH,
  readLogValue,
  redactingLogger,
  redactThrown,
  textRedactor,
} from "./redact";
import { nextProviderId, registerConfigured } from "./registry";
import { negotiate } from "./version";

/**
 * Configuring a provider (plugins §6.3): `provider(config)` validates the
 * config and builds the facets from the validated output.
 *
 * - **A synchronous schema** (or none): validated at once. Invalid, it throws
 *   a `ConfigError` carrying the issues; valid, the facets are built now and
 *   `ready` is already resolved. What the schema or the facet build throws
 *   instead is rethrown as a redacted copy (same class; declared secrets
 *   and credential shapes gone from message, stack, cause and fields).
 * - **An asynchronous schema**: `provider(config)` returns at once and the
 *   first validation starts. Each facet is a stand-in until it succeeds. `ready` rejects with the same redacted copy the synchronous
 *   path throws. A validation in flight is shared by everyone waiting on it; a
 *   success is kept; a failure is kept only until someone asks again, so a
 *   transient fault (a network call inside the schema) clears on the next
 *   attempt.
 */

/**
 * Everything known about one configured provider, whatever its config's
 * type: what depends on that type (the definition, the input, the validated
 * config) is held by the closures `configure` makes.
 */
interface ProviderState {
  /** Its identity. */
  readonly identity: ProviderIdentity;
  /** The declared secrets' values in what the user passed. */
  readonly inputSecrets: () => LogValue[];
  /** The declared secrets' current values: the validated config's once known, else the input's. */
  readonly secrets: () => LogValue[];
  /** Starts a validation of the input again (asynchronous schema only). */
  readonly revalidate: () => Promise<SummonFacet | undefined>;
  /**
   * The summon facet built again from the definition and the validated
   * config under another negotiated `api`; `undefined` when the definition
   * has no summon facet or the config is not validated yet.
   */
  readonly summonAt: (api: ProviderApiVersions) => SummonFacet | undefined;
  /** Whether the config has been validated (always, for a synchronous schema). */
  known: boolean;
  /** The summon facet, once built. */
  facet: SummonFacet | undefined;
  /** The execute facet, once built. */
  execute: ExecuteFacet | undefined;
  /** The latest validation's promise: what `ready` answers. */
  current: Promise<void>;
  /** The validation in flight, if one is. */
  inFlight: Promise<SummonFacet | undefined> | undefined;
  /**
   * What building the facets from a valid config threw: deterministic for
   * that config, so kept, and every later settle rejects with it.
   */
  fatal: LogValue;
  /**
   * Whether the latest validation rejected (and no newer one has started):
   * what makes an unknown config `"failed"` rather than `"pending"`.
   */
  failed: boolean;
  /** Its entry in the per-process registry, held here so it lives as long as the provider does. */
  entry: RegisteredProvider | undefined;
}

/** Configured providers, and the stand-in facets (summon and execute) of pending ones, to their state. */
const STATES = new WeakMap<object, ProviderState>();

/**
 * States by a configured provider's `validate` function: a spread of a
 * configured provider copies it, so this finds the instance behind a copy
 * whose facet was replaced.
 */
const VALIDATORS = new WeakMap<object, ProviderState>();

/** Declared secret paths by identity, for the secrets of a configured provider copied by a spread. */
const DEFINITIONS = new WeakMap<ProviderIdentity, readonly string[]>();

/** Whether a Standard Schema's answer is a promise of a result rather than the result. */
function isPromiseLike<T>(
  value: StandardSchemaV1.Result<T> | PromiseLike<StandardSchemaV1.Result<T>>,
): value is PromiseLike<StandardSchemaV1.Result<T>> {
  return "then" in value && typeof value.then === "function";
}

/** Reads the value at a dotted path of a config, or `undefined`. */
function readAt(
  value: unknown,
  segments: readonly string[],
  index = 0,
): LogValue {
  if (index === segments.length) {
    return readLogValue(value);
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  return readAt(Reflect.get(value, segments[index]), segments, index + 1);
}

/** Reads the declared secrets' values out of a config (or the input it was validated from). */
function readSecrets(
  paths: readonly string[] | undefined,
  config: unknown,
): LogValue[] {
  return (paths ?? []).map((path) => readAt(config, path.split(".")));
}

/** A Standard Schema issue's path, dotted. */
function issuePath(issue: StandardSchemaV1.Issue): string {
  return (issue.path ?? [])
    .map((segment) =>
      typeof segment === "object" && segment !== null && "key" in segment
        ? String(segment.key)
        : String(segment),
    )
    .join(".");
}

/**
 * The `ConfigError` for a failed validation: the issues' paths and messages,
 * with the input's declared secret values redacted from the messages.
 *
 * Not @bunnery/common's `validateStandard` scrub: the error is for the developer
 * who wrote the config, and the scrub would replace a provider's message that
 * names the value it refused, or a root message naming a key, with
 * `Invalid value`. Declared secrets are what is withheld here.
 */
function invalid(
  state: Pick<ProviderState, "identity" | "inputSecrets">,
  issues: readonly StandardSchemaV1.Issue[],
): ConfigError {
  const redact = textRedactor(state.inputSecrets());
  const listed = issues.map((issue) => ({
    path: issuePath(issue),
    message: redact(issue.message),
  }));
  return new ConfigError(
    `Invalid config for compute provider ${state.identity.name}: ${listed
      .map((issue) =>
        issue.path === "" ? issue.message : `${issue.path}: ${issue.message}`,
      )
      .join("; ")}`,
    { provider: state.identity.name, issues: listed },
  );
}

/** A malformed facet, as a `ConfigError` naming the provider. */
function malformed(identity: ProviderIdentity, what: string): ConfigError {
  return new ConfigError(
    `Compute provider ${identity.name}'s summon facet ${what}`,
    { provider: identity.name },
  );
}

/** Checks what a summon facet declares, so the controller never meets a shape it cannot read. */
/** Whether `value` is one of `allowed`. */
function isOneOf(
  allowed: readonly string[],
  value: string | undefined,
): boolean {
  return allowed.some((item) => item === value);
}

/**
 * Checks a built summon facet at run time: its type says what it should be,
 * and a provider written in JavaScript can still answer anything.
 */
function checkFacet(
  identity: ProviderIdentity,
  facet: SummonFacet,
): SummonFacet {
  if (typeof facet !== "object" || facet === null) {
    throw malformed(identity, "must be an object");
  }
  const candidate: Partial<SummonFacet> = facet;
  if (typeof candidate.summon !== "function") {
    throw malformed(identity, "needs a summon function");
  }
  for (const hook of ["release", "status", "cancel"] as const) {
    if (
      candidate[hook] !== undefined &&
      typeof candidate[hook] !== "function"
    ) {
      throw malformed(identity, `has a ${hook} that is not a function`);
    }
  }
  const capabilities: Partial<SummonCapabilities> | undefined =
    candidate.capabilities;
  if (typeof capabilities !== "object" || capabilities === null) {
    throw malformed(identity, "needs capabilities");
  }
  if (!isOneOf(["launch", "scale", "wake"], capabilities.style)) {
    throw malformed(identity, 'needs a style of "launch", "scale" or "wake"');
  }
  if (!isOneOf(["argv", "none", "lookup"], capabilities.passes)) {
    throw malformed(identity, 'needs passes of "argv", "none" or "lookup"');
  }
  if (!isOneOf(["token", "name", "none"], capabilities.dedupe?.kind)) {
    throw malformed(
      identity,
      'needs a dedupe kind of "token", "name" or "none"',
    );
  }
  if (
    !Number.isSafeInteger(capabilities.bootBudgetMs) ||
    capabilities.bootBudgetMs! <= 0
  ) {
    throw malformed(
      identity,
      "needs bootBudgetMs, a positive whole number of ms",
    );
  }
  const shutdown = capabilities.shutdown;
  if (
    typeof shutdown !== "object" ||
    shutdown === null ||
    !["SIGTERM", "SIGINT", "none"].includes(shutdown.signal) ||
    !Number.isSafeInteger(shutdown.graceMs) ||
    shutdown.graceMs < 0
  ) {
    throw malformed(
      identity,
      'needs shutdown: { signal: "SIGTERM" | "SIGINT" | "none", graceMs: a whole number of ms }',
    );
  }
  if (
    capabilities.maxLifetimeMs !== null &&
    (!Number.isSafeInteger(capabilities.maxLifetimeMs) ||
      capabilities.maxLifetimeMs! <= 0)
  ) {
    throw malformed(
      identity,
      "needs maxLifetimeMs: a positive whole number of ms, or null",
    );
  }
  if (typeof capabilities.enforcesLifetime !== "boolean") {
    throw malformed(identity, "needs enforcesLifetime, a boolean");
  }
  return facet;
}

/** The logger a provider's setup and preflight see: the default, bound to it, redacting. */
function providerLogger(state: ProviderState) {
  return redactingLogger(
    createJobsLogger(undefined, { provider: state.identity.name }, "provider"),
    state.secrets(),
  );
}

/**
 * Builds the facets from a validated config, and records it as known — only
 * once the build has succeeded.
 */
function adopt<TConfig, TInput>(
  state: ProviderState,
  definition: ComputeProviderDefinition<TConfig, TInput>,
  config: TConfig,
  keep: (config: TConfig) => void,
): SummonFacet | undefined {
  const { summon: build, execute: buildExecute } = definition;
  const context = (): ProviderSetupContext => ({
    api: negotiate(state.identity.apiVersion),
    hostVersion: JOBS_VERSION,
    logger: redactingLogger(
      createJobsLogger(
        undefined,
        { provider: state.identity.name },
        "provider",
      ),
      readSecrets(definition.secrets, config),
    ),
  });
  const facet =
    build === undefined
      ? undefined
      : checkFacet(state.identity, build(config, context()));
  const execute =
    buildExecute === undefined
      ? undefined
      : checkExecuteFacet(state.identity, buildExecute(config, context()));
  keep(config);
  state.facet = facet;
  state.execute = execute;
  state.known = true;
  return facet;
}

/** Starts one asynchronous validation, shared until it settles. */
function attempt<TConfig>(
  state: ProviderState,
  result: PromiseLike<StandardSchemaV1.Result<TConfig>>,
  build: (config: TConfig) => SummonFacet | undefined,
  secretsOf: (config: TConfig) => LogValue[],
): Promise<SummonFacet | undefined> {
  // This validation's shared promise, once made: a late failure compares it
  // with `state.inFlight` to tell whether a newer validation is running.
  let settled: Promise<SummonFacet | undefined> | undefined;
  const run = (async () => {
    let outcome: StandardSchemaV1.Result<TConfig>;
    try {
      try {
        outcome = await result;
      } catch (error) {
        // The schema's own code threw: redacted, as provider(config) does.
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrows what the provider's code threw, redacted: JavaScript lets it throw any value, and callers match on its class or name
        throw redactThrown(error, state.inputSecrets());
      }
      if (outcome.issues !== undefined) {
        throw invalid(state, outcome.issues);
      }
    } catch (error) {
      // A failure, perhaps late and after this validation was abandoned:
      // whoever still waits on it takes a success another validation
      // reached meanwhile, or joins the one in flight, before failing.
      if (state.known) {
        return state.facet;
      }
      if (state.inFlight !== undefined && state.inFlight !== settled) {
        return await state.inFlight;
      }
      throw error;
    }
    // Any success is as good as another (the input never changes): the
    // first one adopts, a later one — abandoned or in parallel — reuses it.
    if (state.known) {
      return state.facet;
    }
    if (state.fatal !== undefined) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrows the stored value unchanged; callers match on its class or name
      throw state.fatal;
    }
    try {
      return build(outcome.value);
    } catch (error) {
      // A valid config whose facets cannot be built fails the same way
      // every time: kept, not retried — redacted, as provider(config) does.
      state.fatal = redactThrown(error, [
        ...state.inputSecrets(),
        ...secretsOf(outcome.value),
      ]);
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrows what the provider's code threw, redacted: JavaScript lets it throw any value, and callers match on its class or name
      throw state.fatal;
    }
  })();
  const shared = run.finally(() => {
    // Dropped once settled: a success is kept in `state`, a failure is
    // retried by whoever asks next.
    if (state.inFlight === shared) {
      state.inFlight = undefined;
    }
  });
  settled = shared;
  state.inFlight = shared;
  state.failed = false;
  const current = run.then(() => undefined);
  // `ready` may never be awaited; its rejection must not be unhandled. A
  // rejection of the latest validation marks the provider failed until the
  // next one starts.
  current.catch(() => {
    if (state.current === current) {
      state.failed = true;
    }
  });
  shared.catch(() => {});
  state.current = current;
  return shared;
}

/**
 * Abandons a validation that outlasted a caller's timeout: it stops being
 * the one new callers join, so the next settle starts a fresh one in
 * parallel. It keeps running for whoever already waits on it (another
 * controller, `ready`), and its answer, however late, still counts.
 */
function abandon(
  state: ProviderState,
  inFlight: Promise<SummonFacet | undefined> | undefined,
): void {
  if (inFlight !== undefined && state.inFlight === inFlight) {
    state.inFlight = undefined;
  }
}

/** Validates the input again (asynchronous schema only), or joins the validation in flight. */
function settle(state: ProviderState): Promise<SummonFacet | undefined> {
  if (state.known) {
    return Promise.resolve(state.facet);
  }
  if (state.fatal !== undefined) {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the reason passes through exactly as it was given
    return Promise.reject(state.fatal);
  }
  if (state.inFlight !== undefined) {
    return state.inFlight;
  }
  return state.revalidate();
}

/**
 * The stand-in summon facet of a provider whose config validates
 * asynchronously: its calls wait for the config, and its `capabilities` are
 * unknown (a `ConfigError`) until then.
 */
function standIn(state: ProviderState): SummonFacet {
  const real = async (): Promise<SummonFacet> => (await settle(state))!;
  const facet: SummonFacet = Object.freeze({
    get capabilities(): SummonCapabilities {
      if (state.facet === undefined) {
        throw new ConfigError(
          `Compute provider ${state.identity.name}'s config is still being validated: await its ready before reading capabilities`,
          { provider: state.identity.name },
        );
      }
      return state.facet.capabilities;
    },
    summon: async (request, context) =>
      await (await real()).summon(request, context),
    release: async (request, context) => {
      const target = await real();
      if (target.release === undefined) {
        throw malformed(state.identity, "has no release");
      }
      await target.release(request, context);
    },
    status: async (handles, context) => {
      const target = await real();
      return target.status === undefined
        ? []
        : await target.status(handles, context);
    },
    cancel: async (handles, context) => {
      await (await real()).cancel?.(handles, context);
    },
  } satisfies SummonFacet);
  STATES.set(facet, state);
  return facet;
}

/**
 * The stand-in execute facet of a provider whose config validates
 * asynchronously: its calls wait for the config, and its `capabilities` are
 * unknown (a `ConfigError`) until then. A remote worker waits for the real
 * facet (`executeReadiness`) before it reads anything.
 */
function executeStandIn(state: ProviderState): ExecuteFacet {
  const real = async (): Promise<ExecuteFacet> => {
    await settle(state);
    return state.execute!;
  };
  const facet: ExecuteFacet = Object.freeze({
    get capabilities(): TransportCapabilities {
      if (state.execute === undefined) {
        throw new ConfigError(
          `Compute provider ${state.identity.name}'s config is still being validated: await its ready before reading capabilities`,
          { provider: state.identity.name },
        );
      }
      return state.execute.capabilities;
    },
    get runtime(): string | undefined {
      return state.execute?.runtime;
    },
    send: async (request, context) =>
      await (
        await real()
      ).send!(request, context),
    locate: async (context) => {
      const target = await real();
      if (target.locate === undefined) {
        throw new ConfigError(
          `Compute provider ${state.identity.name}'s execute facet has no locate: the target's url is used`,
          { provider: state.identity.name },
        );
      }
      return await target.locate(context);
    },
  } satisfies ExecuteFacet);
  STATES.set(facet, state);
  return facet;
}

/**
 * Internal: `provider(config)`. Validates now when the schema answers
 * synchronously, and builds the facets.
 *
 * @throws {ConfigError} for an invalid config under a synchronous schema, or
 *   a malformed facet.
 */
export function configure<TConfig, TInput>(
  definition: ComputeProviderDefinition<TConfig, TInput>,
  identity: ProviderIdentity,
  input: TInput | undefined,
): ConfiguredProvider<TConfig> {
  DEFINITIONS.set(identity, definition.secrets ?? []);
  /** The validated config, once known: `state.known` says when. */
  const cell: { config?: TConfig } = {};
  const keep = (config: TConfig): void => {
    cell.config = config;
  };
  const inputSecrets = (): LogValue[] => readSecrets(definition.secrets, input);
  const secretsOf = (config: TConfig): LogValue[] =>
    readSecrets(definition.secrets, config);
  const state: ProviderState = {
    identity,
    inputSecrets,
    secrets: () => (state.known ? secretsOf(cell.config!) : inputSecrets()),
    revalidate: () => {
      const schema = definition.config!;
      let again:
        | StandardSchemaV1.Result<TConfig>
        | PromiseLike<StandardSchemaV1.Result<TConfig>>;
      try {
        again = schema["~standard"].validate(input);
      } catch (error) {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the reason passes through exactly as it was given
        return attempt(state, Promise.reject(error), build, secretsOf);
      }
      return attempt(
        state,
        isPromiseLike(again) ? again : Promise.resolve(again),
        build,
        secretsOf,
      );
    },
    summonAt: (api) => {
      const { summon } = definition;
      if (summon === undefined || !state.known) {
        return undefined;
      }
      const config = cell.config!;
      return checkFacet(
        identity,
        summon(config, {
          api,
          hostVersion: JOBS_VERSION,
          logger: redactingLogger(
            createJobsLogger(
              undefined,
              { provider: identity.name },
              "provider",
            ),
            secretsOf(config),
          ),
        }),
      );
    },
    known: false,
    facet: undefined,
    execute: undefined,
    current: Promise.resolve(),
    inFlight: undefined,
    fatal: undefined,
    failed: false,
    entry: undefined,
  };
  function build(config: TConfig): SummonFacet | undefined {
    return adopt(state, definition, config, keep);
  }

  const schema = definition.config;
  // What the schema or the facet build throws is the provider's own code,
  // and may quote the config: rethrown with the declared secrets redacted,
  // those of the input and, once validated, of the config.
  let result:
    | StandardSchemaV1.Result<TConfig>
    | PromiseLike<StandardSchemaV1.Result<TConfig>>;
  try {
    result =
      schema === undefined
        ? // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a provider without a config schema: the definition's TInput defaults to its TConfig, and with no schema the input is the config
          { value: input as TConfig }
        : schema["~standard"].validate(input);
  } catch (error) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrows what the provider's code threw, redacted: JavaScript lets it throw any value, and callers match on its class or name
    throw redactThrown(error, inputSecrets());
  }
  let summon: SummonFacet | undefined;
  let execute: ExecuteFacet | undefined;
  if (isPromiseLike(result)) {
    void attempt(state, result, build, secretsOf);
    summon = definition.summon === undefined ? undefined : standIn(state);
    execute =
      definition.execute === undefined ? undefined : executeStandIn(state);
  } else {
    if (result.issues !== undefined) {
      throw invalid(state, result.issues);
    }
    try {
      summon = build(result.value);
      execute = state.execute;
    } catch (error) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrows what the provider's code threw, redacted: JavaScript lets it throw any value, and callers match on its class or name
      throw redactThrown(error, [
        ...inputSecrets(),
        ...secretsOf(result.value),
      ]);
    }
  }

  const describe = (): Readonly<Record<string, string>> => {
    if (!state.known || definition.describe === undefined) {
      return {};
    }
    const facts = definition.describe(cell.config!);
    const secrets = secretsOf(cell.config!).filter(
      (secret): secret is string =>
        typeof secret === "string" && secret.length > 0,
    );
    // A secret long enough to redact is matched in every form the redactor
    // matches (URL-encoded among them); a shorter one only as the whole fact.
    const forms = secrets.map((secret) =>
      secret.length >= MIN_SECRET_LENGTH ? encodedForms(secret) : [],
    );
    return Object.fromEntries(
      Object.entries(facts).filter(
        ([, value]) =>
          !secrets.some(
            (secret, index) =>
              value === secret ||
              forms[index].some((form) => String(value).includes(form)),
          ),
      ),
    );
  };

  const validate = async (options?: {
    signal?: AbortSignal;
  }): Promise<readonly ProviderCheck[]> => {
    await settle(state);
    if (definition.validate === undefined) {
      return [];
    }
    return await definition.validate(
      cell.config!,
      providerCallContext(
        options?.signal ?? new AbortController().signal,
        providerLogger(state),
      ),
    );
  };

  const configured: ConfiguredProvider<TConfig> = Object.freeze({
    provider: identity,
    get config(): TConfig {
      // `undefined` until an asynchronous config is validated (`ready`).
      return cell.config!;
    },
    get ready(): Promise<void> {
      return state.current;
    },
    ...(summon === undefined ? {} : { summon }),
    ...(execute === undefined ? {} : { execute }),
    describe,
    validate,
    [CONFIGURED_PROVIDER]: true as const,
  });
  STATES.set(configured, state);
  VALIDATORS.set(validate, state);
  state.entry = {
    id: nextProviderId(identity),
    identity,
    definition,
    configured,
    readiness: () => readinessOf(state),
    secrets: state.secrets,
    buildError: () => state.fatal,
  };
  registerConfigured(state.entry);
  return configured;
}

/** How far a provider's config has got (see {@link RegisteredProvider.readiness}). */
function readinessOf(state: ProviderState): ProviderReadiness {
  if (state.known) {
    return "ready";
  }
  return state.fatal !== undefined || state.failed ? "failed" : "pending";
}

/**
 * Internal: the registry entry of a configured provider, or of a spread of
 * one (found through its stand-in facet or its `validate`), or `undefined`
 * for anything that cannot be traced to an instance.
 */
export function registeredProvider(configured: {
  /** Its summon facet: a pending provider's stand-in leads to its state. */
  readonly summon?: object;
  /** Its execute facet: likewise. */
  readonly execute?: object;
  /** Its preflight: a spread keeps the instance's own. */
  readonly validate?: object;
}): RegisteredProvider | undefined {
  const state =
    STATES.get(configured) ??
    stateOfFacet(configured.summon) ??
    stateOfFacet(configured.execute) ??
    (typeof configured.validate === "function"
      ? VALIDATORS.get(configured.validate)
      : undefined);
  return state?.entry;
}

/** The state behind a stand-in facet, or `undefined`. */
function stateOfFacet(facet: object | undefined): ProviderState | undefined {
  return facet === undefined ? undefined : STATES.get(facet);
}

/** Internal: how an execute facet stands, for a remote worker (see {@link executeReadiness}). */
export interface ExecuteReadiness {
  /** The real facet, or `undefined` while the config is validating (or failed to build). */
  settled: () => ExecuteFacet | undefined;
  /** Waits for the real facet, joining a validation in flight; rejects with its failure. */
  settle: () => Promise<ExecuteFacet>;
}

/**
 * Internal, for a remote worker: how a provider's execute facet stands.
 * `settled` is the real facet when it can be read now (always, except for
 * the stand-in of a provider whose config is still validating); `settle`
 * waits for it, sharing a validation in flight and retrying one that failed.
 */
export function executeReadiness(facet: ExecuteFacet): ExecuteReadiness {
  const state = STATES.get(facet);
  if (state === undefined) {
    return { settled: () => facet, settle: async () => facet };
  }
  return {
    settled: () => (state.known ? state.execute : undefined),
    settle: async () => {
      await settle(state);
      return state.execute!;
    },
  };
}

/** Internal: how a summoner's facet stands, for the controller (see {@link facetReadiness}). */
export interface FacetReadiness {
  /** The real facet, or `undefined` while the config is validating (or failed to build). */
  settled: () => SummonFacet | undefined;
  /** What building the facet threw, for good; `undefined` otherwise. */
  fatal: () => LogValue;
  /**
   * Whether the config is known to have failed: building the facet threw, or
   * the latest validation rejected and none newer has started. `false` while
   * one is in flight.
   */
  failed: () => boolean;
  /** Waits for the real facet, joining a validation in flight; rejects with its failure. */
  settle: () => Promise<SummonFacet>;
  /**
   * Gives up on the validation `waited` (a promise this `settle` returned)
   * joined, after the caller's timeout passed: the next `settle` starts a
   * fresh one. Only that validation: if another caller has since abandoned it
   * and a newer one is in flight, the newer one is left alone.
   */
  abandon: (waited: Promise<SummonFacet>) => void;
}

/**
 * Internal, for the controller: how a summoner's facet stands. `settled` is
 * the real facet when it can be called now (always, except for the stand-in
 * of a provider whose config is still validating); `settle` waits for it,
 * sharing a validation in flight and retrying one that failed.
 */
export function facetReadiness(facet: SummonFacet): FacetReadiness {
  const state = STATES.get(facet);
  if (state === undefined) {
    return {
      settled: () => facet,
      fatal: () => undefined,
      failed: () => false,
      settle: async () => facet,
      abandon: () => {},
    };
  }
  // Each promise `settle` returned, to the validation it joined, so a
  // caller abandons that one and never whatever is in flight by then.
  const joined = new WeakMap<
    Promise<SummonFacet>,
    Promise<SummonFacet | undefined>
  >();
  return {
    settled: () => (state.known ? state.facet : undefined),
    fatal: () => state.fatal,
    failed: () => readinessOf(state) === "failed",
    settle: () => {
      const validation = settle(state);
      const waited = validation.then((facet) => facet!);
      joined.set(waited, validation);
      return waited;
    },
    abandon: (waited) => abandon(state, joined.get(waited)),
  };
}

/**
 * Internal: the declared secrets' values of a configured provider (or a
 * spread of one): what its call contexts redact. Before an asynchronous
 * config is validated, the input's values at the same paths.
 */
export function providerSecrets<TConfig>(configured: {
  /** The provider's identity. */
  readonly provider: ProviderIdentity;
  /** Its config. */
  readonly config?: TConfig;
  /** Its summon facet: a pending provider's stand-in leads to its live state. */
  readonly summon?: object;
  /** Its execute facet: likewise. */
  readonly execute?: object;
}): LogValue[] {
  // The live state, through the configured provider or — for a spread taken
  // before an asynchronous config was validated, whose `config` is a stale
  // `undefined` — through the stand-in facet it copied.
  const state =
    STATES.get(configured) ??
    stateOfFacet(configured.summon) ??
    stateOfFacet(configured.execute);
  if (state !== undefined) {
    return state.secrets();
  }
  const paths = DEFINITIONS.get(configured.provider);
  return paths === undefined ? [] : readSecrets(paths, configured.config);
}

/**
 * Internal: a configured provider's summon facet built again from its
 * definition and validated config, as if the host had negotiated `api`
 * instead: what the conformance kit's at-capacity version check calls, to
 * see what the provider does under an older summon minor. `undefined` when
 * the definition is not known (a summoner built by hand) or has no summon
 * facet, or the config is not validated yet.
 *
 * @throws what the provider's facet factory throws, or a `ConfigError` for a
 *   malformed facet.
 */
export function summonFacetAt(
  configured: {
    /** The provider's identity. */
    readonly provider: ProviderIdentity;
    /** Its summon facet, as configured. */
    readonly summon?: SummonFacet;
    /** Its execute facet, as configured. */
    readonly execute?: ExecuteFacet;
  },
  api: ProviderApiVersions,
): SummonFacet | undefined {
  const state =
    STATES.get(configured) ??
    stateOfFacet(configured.summon) ??
    stateOfFacet(configured.execute);
  return state?.summonAt(api);
}
