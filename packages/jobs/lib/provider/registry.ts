import type { StandardSchemaV1 } from "@bunnery/common";
import type { LogValue } from "../shared/logger";
import type { ConfiguredProvider, ProviderIdentity } from "./define";

/**
 * The per-process registry of configured providers:
 * what `GET /providers` lists and what `/providers/:id/…` finds.
 *
 * Every `provider(config)` registers the instance it makes, under an id
 * `name@version~<n>`: the nth instance of that `name@version` configured in
 * this process, counted from 1. An id is never reused, so it is stable for
 * the process's life, and meaningless in any other process.
 *
 * The registry holds its entries weakly: an instance nothing references any
 * more (no controller, no variable) drops out of the list once it is
 * collected. Its id is not handed out again.
 */

/** How far a configured provider's config has got. */
export type ProviderReadiness = "ready" | "pending" | "failed";

/**
 * Internal: what the registry keeps of a provider's definition, whatever its
 * config's type: its identity, its config schema and its secrets' paths.
 */
export interface RegisteredDefinition extends ProviderIdentity {
  /** The config's schema, when the definition has one. */
  readonly config?: StandardSchemaV1;
  /** The dotted paths of the config's secrets. */
  readonly secrets?: readonly string[];
  /**
   * The definition's `summon`, when it has one: only its presence is read
   * here, since its parameter is the config's own type.
   */
  readonly summon?: object;
  /** The definition's `execute`, when it has one (presence only, as `summon`). */
  readonly execute?: object;
  /** The definition's `validate` preflight, when it has one (presence only, as `summon`). */
  readonly validate?: object;
}

/** Internal: one configured provider, as the registry holds it. */
export interface RegisteredProvider {
  /** Its id, `name@version~<n>`. */
  readonly id: string;
  /** Its identity. */
  readonly identity: ProviderIdentity;
  /** The definition it was made from: its schema, whether it has a preflight. */
  readonly definition: RegisteredDefinition;
  /** The configured instance itself, seen without its config (whose type is the provider's own). */
  readonly configured: Omit<ConfiguredProvider, "config">;
  /**
   * Whether its config is known (`"ready"`), still validating (`"pending"`),
   * or rejected — the latest validation failed, or building the facets threw
   * (`"failed"`).
   */
  readonly readiness: () => ProviderReadiness;
  /** Its declared secrets' current values, for redaction. */
  readonly secrets: () => LogValue[];
  /**
   * What building its facets from a valid config threw, kept for good
   * (`readiness` is then `"failed"`); `undefined` otherwise.
   */
  readonly buildError: () => LogValue;
}

/** The last `n` handed out, per `name@version`. */
const COUNTERS = new Map<string, number>();

/** Every live entry, by id, in the order they were configured. */
const ENTRIES = new Map<string, WeakRef<RegisteredProvider>>();

/** Drops an entry once what it refers to is collected. */
const FINALIZER = new FinalizationRegistry<string>((id) => {
  const ref = ENTRIES.get(id);
  if (ref !== undefined && ref.deref() === undefined) {
    ENTRIES.delete(id);
  }
});

/**
 * Internal: the next id for an instance of `identity`, `name@version~<n>`.
 * Called once per configured instance.
 */
export function nextProviderId(identity: ProviderIdentity): string {
  const key = `${identity.name}@${identity.version}`;
  const n = (COUNTERS.get(key) ?? 0) + 1;
  COUNTERS.set(key, n);
  return `${key}~${n}`;
}

/**
 * Internal: records a configured instance. The entry is held weakly: the
 * caller keeps it alive for as long as the configured provider is.
 */
export function registerConfigured(entry: RegisteredProvider): void {
  ENTRIES.set(entry.id, new WeakRef(entry));
  FINALIZER.register(entry, entry.id);
}

/** Internal: every configured provider still alive in this process, oldest first. */
export function configuredProviders(): RegisteredProvider[] {
  const live: RegisteredProvider[] = [];
  for (const [id, ref] of ENTRIES) {
    const entry = ref.deref();
    if (entry === undefined) {
      ENTRIES.delete(id);
    } else {
      live.push(entry);
    }
  }
  return live;
}

/** Internal: the configured provider with this id, if it is still alive. */
export function configuredProvider(id: string): RegisteredProvider | undefined {
  return ENTRIES.get(id)?.deref();
}
