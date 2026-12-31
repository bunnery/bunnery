import type { Logger } from "../shared/logger";
import type { ProviderApiVersions } from "./define";

/**
 * The contexts a provider is handed: once when it is configured
 * ({@link ProviderSetupContext}), and on every facet call
 * ({@link ProviderCallContext}).
 */

/** What every facet call receives. */
export interface ProviderCallContext {
  /**
   * Aborted when the call's timeout passes: a summon's `summonTimeout`, an
   * execute call's remaining attempt time. Honour it.
   */
  readonly signal: AbortSignal;
  /**
   * A logger bound to the controller's queue and the attempt, with the
   * provider's declared secrets and the usual credential shapes redacted.
   */
  readonly logger: Logger;
  /**
   * The `fetch` to use for every platform call. The global one, except under
   * the conformance kit (`./provider/testing`), which replaces it to route
   * and record platform requests: a provider calling the global `fetch`
   * directly fails the kit's routing check.
   */
  readonly fetch: typeof fetch;
  /** The host's clock, epoch ms. */
  readonly now: () => number;
}

/** What a facet factory receives once, when a provider is configured. */
export interface ProviderSetupContext {
  /**
   * The versions the host negotiated for this provider, per facet, as
   * `"major.minor"`: the lower of the provider's and the host's minor. A
   * provider written for a newer minor can degrade here.
   */
  readonly api: ProviderApiVersions;
  /** The host's @bunnery/jobs version, for diagnostics only. Never branch on it; branch on `api`. */
  readonly hostVersion: string;
  /** A logger bound to the provider, with its declared secrets redacted. */
  readonly logger: Logger;
}

/**
 * Internal: the property a `SummonController`'s options carry the conformance
 * kit's `fetch` under, so its calls' `ctx.fetch` is the kit's.
 * A `Symbol.for` key, so a kit from another copy of the package
 * still reaches it. Internal and not part of the public API: no entry
 * exports it, and it is reachable only by a deep import into `lib/` (the
 * `./lib/*` exports pattern). Nothing but the kit sets it.
 */
export const PROVIDER_FETCH_PROBE: unique symbol = Symbol.for(
  "@bunnery/jobs:provider-fetch-probe",
);

/**
 * Internal: `options` with the conformance kit's `fetch` set under
 * {@link PROVIDER_FETCH_PROBE}, typed as they were, so a kit builds a
 * controller's options as its type says and adds the probe after.
 */
export function withFetchProbe<TOptions extends object>(
  options: TOptions,
  probe: typeof fetch,
): TOptions {
  Reflect.set(options, PROVIDER_FETCH_PROBE, probe);
  return options;
}

/** Whether a value can be called as `fetch`: a function. */
function isFetch(value: unknown): value is typeof fetch {
  return typeof value === "function";
}

/** A value as `fetch`, when it is a function. */
function readFetch(value: unknown): typeof fetch | undefined {
  return isFetch(value) ? value : undefined;
}

/** Internal: the conformance kit's `fetch` that `options` carry under {@link PROVIDER_FETCH_PROBE}, or `undefined`. */
export function readFetchProbe(options: object): typeof fetch | undefined {
  return readFetch(Reflect.get(options, PROVIDER_FETCH_PROBE));
}

/**
 * Internal: a call context. The one place one is built, so every facet call
 * (the controller's, and `ConfiguredProvider.validate`) gets the same shape.
 */
export function providerCallContext(
  /** The call's abort signal. */
  signal: AbortSignal,
  /** The call's logger, already redacting. */
  logger: Logger,
  /** The `fetch` to hand the provider. Defaults to the global one. */
  fetchFn: typeof fetch = globalThis.fetch,
): ProviderCallContext {
  return {
    signal,
    logger,
    fetch: fetchFn,
    now: Date.now,
  };
}
