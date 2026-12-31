/**
 * Operators' display names for the screens that say who did something
 * (`<OperatorName>` renders them). The signed-in operator is named by `GET /operators/me`; anyone
 * else by `POST /operators/lookup`, when the API has a lookup (`/meta`'s
 * `operatorNames`) and the operator holds `operators:read` on the scope on
 * screen. Every id rendered in one tick goes in one request (at most
 * `OPERATOR_LOOKUP_MAX_IDS` ids each), and each name stays in the query
 * cache, which ending the session clears. Without a name, the id is shown,
 * as it is while the lookup runs.
 *
 * Only the screens that show who acted import this module, so it stays out
 * of the first load.
 */
import type { SecurityClient } from "../api/client";
import { OPERATOR_LOOKUP_MAX_IDS } from "@bunnery/security/control/contract";
import { useQuery } from "@tanstack/react-query";
import { dataOf } from "../api/client";
import { useSecurityClient } from "../context";
import { canPerform, useMeta, usePermissions } from "../meta/hooks";
import { useMe } from "../meta/me";
import { META_KEY } from "../queryClient";
import type { JsonObject } from "@bunnery/contract";
import { readError } from "@bunnery/contract";
import { objectOf, stringOf } from "../json";

/** How long a name is kept before it is asked again, ms. */
const NAME_STALE_MS = 5 * 60_000;

/** One id waiting for its name. */
interface Waiting {
  /** Settles with the name, or `null`. */
  readonly resolve: (name: string | null) => void;
  /** Fails with the lookup's error. */
  readonly reject: (error: Error) => void;
  /** The asking query's signal. */
  readonly signal: AbortSignal;
}

/** The ids asked in one tick, by scope, then id. */
type Batch = Map<string, Map<string, Waiting[]>>;

/** Each client's batch being gathered (sent at the end of the tick). */
const BATCHES = new WeakMap<SecurityClient, Batch>();

/** Sends `ids` (at most the route's limit) on `scope`, and settles their waiters. */
async function send(
  api: SecurityClient,
  scope: string,
  ids: readonly string[],
  waiting: ReadonlyMap<string, Waiting[]>,
): Promise<void> {
  const all = ids.flatMap((id) => waiting.get(id) ?? []);
  // The request stops once every query that asked has stopped.
  const controller = new AbortController();
  const stopped = () => {
    if (all.every((waiter) => waiter.signal.aborted)) controller.abort();
  };
  for (const waiter of all)
    waiter.signal.addEventListener("abort", stopped, { once: true });
  try {
    const found = await dataOf(
      api.client.post("/operators/lookup", {
        body: { ids: [...ids], scope },
        signal: controller.signal,
      }),
    );
    const names = new Map(found.operators.map((op) => [op.id, op.name]));
    for (const id of ids)
      for (const waiter of waiting.get(id) ?? [])
        waiter.resolve(names.get(id) ?? null);
  } catch (error) {
    for (const waiter of all) waiter.reject(readError(error));
  } finally {
    for (const waiter of all)
      waiter.signal.removeEventListener("abort", stopped);
  }
}

/** `id`'s name on `scope`, asked with every other id asked in this tick. */
function loadName(
  api: SecurityClient,
  scope: string,
  id: string,
  signal: AbortSignal,
): Promise<string | null> {
  let batch = BATCHES.get(api);
  if (batch === undefined) {
    const gathering: Batch = new Map();
    batch = gathering;
    BATCHES.set(api, gathering);
    queueMicrotask(() => {
      BATCHES.delete(api);
      for (const [onScope, waiting] of gathering) {
        const ids = [...waiting.keys()];
        for (let at = 0; at < ids.length; at += OPERATOR_LOOKUP_MAX_IDS)
          void send(
            api,
            onScope,
            ids.slice(at, at + OPERATOR_LOOKUP_MAX_IDS),
            waiting,
          );
      }
    });
  }
  let waiting = batch.get(scope);
  if (waiting === undefined) {
    waiting = new Map();
    batch.set(scope, waiting);
  }
  const list = waiting.get(id) ?? [];
  waiting.set(id, list);
  return new Promise((resolve, reject) => {
    list.push({ resolve, reject, signal });
  });
}

/** The query key of an operator's name on a scope (kept when a screen resets its own queries). */
export function operatorNameKey(scope: string, id: string) {
  return [META_KEY, "operatorName", scope, id] as const;
}

/**
 * `id`'s display name: the signed-in operator's from `/operators/me`,
 * anyone else's looked up; `null` while unknown, when there is none, or
 * for `id` `null` (nothing asked).
 */
export function useOperatorName(id: string | null): string | null {
  const api = useSecurityClient();
  const meta = useMeta();
  const me = useMe();
  const permissions = usePermissions();
  const own = id !== null && id === me.id;
  const scope = permissions.scope;
  const query = useQuery({
    queryKey: operatorNameKey(scope, id ?? ""),
    enabled:
      id !== null &&
      !own &&
      // An older API answers no such field: no lookup.
      meta.operatorNames === true &&
      canPerform(permissions, "operators:read"),
    staleTime: NAME_STALE_MS,
    queryFn: ({ signal }) => loadName(api, scope, id ?? "", signal),
  });
  if (own) return me.name;
  return id === null ? null : (query.data ?? null);
}

/** What kind of actor an audit entry's hashed body records (`entry.actor.kind`), `operator` when it says nothing. */
export function actorKindOf(entry: Readonly<JsonObject>): string {
  return stringOf(objectOf(entry.actor)?.kind) ?? "operator";
}
