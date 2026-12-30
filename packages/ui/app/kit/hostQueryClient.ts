/**
 * An embedded UI on the host's TanStack Query client: the UI's queries and
 * mutations live in the host's caches (its devtools, its persister and its
 * own `clear()` see them), while everything the UI does to "every query"
 * touches its own alone.
 *
 * The view is a `QueryClient` over the host's two caches, seen through a
 * filter: a query is the UI's when its hash carries the view's prefix (so a
 * key the UI shares with the host, `["meta"]`, is two entries, never one),
 * a mutation when the view built it. Listing, finding, clearing, listening
 * and the focus and network wake-ups go through the filter; everything else
 * is the host's cache itself. The view keeps the UI's own defaults (its
 * retries, stale times and focus refetches), and makes no cache of its own.
 */
import type {
  DefaultOptions,
  MutationCache,
  MutationCacheNotifyEvent,
  MutationFilters,
  Query,
  QueryCacheNotifyEvent,
  QueryFilters,
  QueryKey,
} from "@tanstack/react-query";
import { hashKey, notifyManager, QueryClient } from "@tanstack/react-query";

/** How many views were made, so each has its own prefix. */
let views = 0;

/** Whether `key` names a member of `object` (its own, or its prototype's). */
function isMemberOf<T extends object>(
  object: T,
  key: string | symbol,
): key is keyof T & (string | symbol) {
  return key in object;
}

/** A function of type `V`, callable as `V` declares. */
type Callable<V> = V extends (...args: infer A) => infer R
  ? (...args: A) => R
  : never;

/** Whether `value` is a function: a method, once read from its object. */
function isCallable<V>(value: V): value is V & Callable<V> {
  return typeof value === "function";
}

/**
 * `target` with `overrides` in place of some members; every other member is
 * the target's own, bound to it (the caches keep private state, which a
 * proxy as `this` could not reach).
 */
function filtered<T extends object, O extends object>(
  target: T,
  overrides: O,
): T {
  return new Proxy(target, {
    get(object, key) {
      if (isMemberOf(overrides, key) && Object.hasOwn(overrides, key)) {
        return overrides[key];
      }
      if (!isMemberOf(object, key)) return undefined;
      const value = object[key];
      return isCallable(value) ? value.bind(object) : value;
    },
  });
}

/**
 * A `QueryClient` for a UI embedded on `host`'s caches, with the UI's
 * `defaults`. `ui` names the UI in the prefix of its queries' hashes.
 */
export function hostQueryClient(
  host: QueryClient,
  defaults: DefaultOptions,
  ui: string,
): QueryClient {
  views += 1;
  const prefix = `@bunnery/ui:${ui}:${views}:`;
  const queries = host.getQueryCache();
  const mutations = host.getMutationCache();
  const isOurs = (query: Pick<Query, "queryHash">) =>
    query.queryHash.startsWith(prefix);
  // A mutation's types vary with its call; it is known by identity alone.
  const built = new WeakSet<object>();
  const isOurMutation = (mutation: object) => built.has(mutation);
  const ourQueries = () => queries.getAll().filter(isOurs);
  const ourMutations = () => mutations.getAll().filter(isOurMutation);

  const queryCache = filtered(queries, {
    getAll: ourQueries,
    findAll: (filters?: QueryFilters) =>
      queries.findAll(filters).filter(isOurs),
    find: (filters: QueryFilters) =>
      queries.findAll({ exact: true, ...filters }).find(isOurs),
    clear: () => {
      notifyManager.batch(() => {
        for (const query of ourQueries()) queries.remove(query);
      });
    },
    subscribe: (listener: (event: QueryCacheNotifyEvent) => void) =>
      queries.subscribe((event) => {
        if (isOurs(event.query)) listener(event);
      }),
    onFocus: () => {
      notifyManager.batch(() => {
        for (const query of ourQueries()) query.onFocus();
      });
    },
    onOnline: () => {
      notifyManager.batch(() => {
        for (const query of ourQueries()) query.onOnline();
      });
    },
  });

  const mutationCache = filtered(mutations, {
    build: (...args: Parameters<MutationCache["build"]>) => {
      const mutation = mutations.build(...args);
      built.add(mutation);
      return mutation;
    },
    getAll: ourMutations,
    findAll: (filters?: MutationFilters) =>
      mutations.findAll(filters).filter(isOurMutation),
    find: (filters: MutationFilters) =>
      mutations.findAll({ exact: true, ...filters }).find(isOurMutation),
    clear: () => {
      notifyManager.batch(() => {
        for (const mutation of ourMutations()) mutations.remove(mutation);
      });
    },
    subscribe: (listener: (event: MutationCacheNotifyEvent) => void) =>
      mutations.subscribe((event) => {
        if (event.mutation !== undefined && isOurMutation(event.mutation)) {
          listener(event);
        }
      }),
    resumePausedMutations: () =>
      notifyManager.batch(() =>
        Promise.all(
          ourMutations()
            .filter((mutation) => mutation.state.isPaused)
            .map((mutation) => mutation.continue().catch(() => undefined)),
        ),
      ),
  });

  return new QueryClient({
    queryCache,
    mutationCache,
    defaultOptions: {
      ...defaults,
      queries: {
        ...defaults.queries,
        queryKeyHashFn: (queryKey: QueryKey) => prefix + hashKey(queryKey),
      },
    },
  });
}

/**
 * Checks an embed's `queryClient` prop, with a `TypeError` naming `fn`:
 * absent, or a TanStack Query client (anything with its caches).
 */
export function checkHostQueryClient(
  value: unknown,
  fn: string,
): asserts value is
  Pick<QueryClient, "getQueryCache" | "getMutationCache"> | undefined {
  if (value === undefined) return;
  if (
    typeof value !== "object" ||
    value === null ||
    !("getQueryCache" in value) ||
    typeof value.getQueryCache !== "function" ||
    !("getMutationCache" in value) ||
    typeof value.getMutationCache !== "function"
  ) {
    throw new TypeError(
      `${fn}: queryClient must be a TanStack Query QueryClient`,
    );
  }
}
