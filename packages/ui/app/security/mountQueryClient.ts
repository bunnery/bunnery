/**
 * The query cache of a mounted or embedded security UI: its own, or a view
 * of the host's TanStack Query client when it was given one. Apart from
 * `queryClient.ts` so the served page, which is never given a host's
 * client, does not load that view.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { CreateQueryClientOptions } from "./queryClient";
import { hostQueryClient } from "../kit/hostQueryClient";
import { createQueryClient, queryDefaults } from "./queryClient";

/** Options of {@link createMountQueryClient}. */
export interface CreateMountQueryClientOptions extends CreateQueryClientOptions {
  /**
   * The host's client, for an embedded UI given one: the UI's queries and
   * mutations then live in its caches, and whatever the UI does to all of
   * them touches its own alone. Default: a client of its own.
   */
  host?: QueryClient;
}

/** A new query cache, over the host's client when one is given. */
export function createMountQueryClient(
  options: CreateMountQueryClientOptions = {},
): QueryClient {
  return options.host === undefined
    ? createQueryClient(options)
    : hostQueryClient(options.host, queryDefaults(options), "security");
}
