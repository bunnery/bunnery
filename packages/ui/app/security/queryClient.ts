/** The security app's query cache. */
import type { DefaultOptions } from "@tanstack/react-query";
import { QueryClient } from "@tanstack/react-query";
import { hostQueryClient } from "../kit/hostQueryClient";
import { isApiError } from "./api/errors";

/** How often a screen re-reads while the live stream is down, ms. */
export const POLL_INTERVAL_MS = 15_000;

/** The meta queries' first key: kept when a screen resets its own. */
export const META_KEY = "meta";

/** Retries a read that failed for a reason a retry can fix (no 4xx). */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && error.status >= 400 && error.status < 500)
    return false;
  return failureCount < 2;
}

/** Options of {@link createQueryClient}. */
export interface CreateQueryClientOptions {
  /** Retry failed reads. Default `true`; tests pass `false`. */
  retry?: boolean;
  /**
   * The host's client, for an embedded UI given one: the UI's queries and
   * mutations then live in its caches, and whatever the UI does to all of
   * them touches its own alone. Default: a client of its own.
   */
  host?: QueryClient;
}

/** A new query cache. */
export function createQueryClient(
  options: CreateQueryClientOptions = {},
): QueryClient {
  const defaultOptions: DefaultOptions = {
    queries: {
      retry: options.retry === false ? false : shouldRetry,
      refetchOnWindowFocus: false,
      staleTime: 5_000,
    },
    mutations: { retry: false },
  };
  return options.host === undefined
    ? new QueryClient({ defaultOptions })
    : hostQueryClient(options.host, defaultOptions, "security");
}

/** Resets a screen's inactive queries ("Reload this screen"), keeping meta. */
export function resetScreenQueries(queryClient: QueryClient): Promise<void> {
  return queryClient.resetQueries({
    type: "inactive",
    predicate: (query) => query.queryKey[0] !== META_KEY,
  });
}
