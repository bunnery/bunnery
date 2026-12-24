/**
 * The kit's view of a host's TanStack Query client (`hostQueryClient`), on
 * which an embedded console runs when the host hands it its `queryClient`:
 * the console's queries and mutations live in the host's caches, a key the
 * two share is two entries, and what the console does to all of its own
 * (the reset when another person signs in, the invalidation after a lock,
 * the cache emptied on unmount, its cache listeners) leaves the host's
 * alone. The negative control runs the same steps on the host's client
 * itself, and they reach the host's.
 */
import type { QueryCacheNotifyEvent } from "@tanstack/react-query";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "bun:test";
import {
  checkHostQueryClient,
  hostQueryClient,
} from "../../../app/kit/hostQueryClient";

/** A key the host and the console both use. */
const SHARED = ["meta", "info"] as const;

/** What the console's steps did to the host's own query and mutation. */
interface Outcome {
  /** The host's data after the console put its own under the same key. */
  hostDataAfterWrite: unknown;
  /** The host's data after the console's "another person signed in" reset. */
  hostDataAfterReset: unknown;
  /** Whether the host's mutation was still in its cache after that reset. */
  hostMutationKept: boolean;
  /** Whether the console's invalidation of all its queries marked the host's. */
  hostInvalidated: boolean;
  /** The cache events the console's listener saw about the host's query. */
  hostEventsSeen: number;
  /** Whether the host's query was still in its cache after the console's unmount. */
  hostQueryKept: boolean;
  /** Whether the host's mutation was still in its cache after the console's unmount. */
  hostMutationKeptAtEnd: boolean;
}

/** The console's steps, on `ui`, beside the host's own query and mutation on `host`. */
async function exercise(host: QueryClient, ui: QueryClient): Promise<Outcome> {
  host.setQueryData(SHARED, "host data");
  const hostMutation = host
    .getMutationCache()
    .build(host, { mutationFn: () => Promise.resolve("done") });
  let hostEventsSeen = 0;
  const off = ui.getQueryCache().subscribe((event: QueryCacheNotifyEvent) => {
    if (event.query.state.data === "host data") hostEventsSeen += 1;
  });
  ui.setQueryData(SHARED, "ui data");
  const hostDataAfterWrite = host.getQueryData<string>(SHARED);
  // What `SecurityIdle` does when another person signed in.
  ui.getMutationCache().clear();
  await ui.resetQueries();
  const hostDataAfterReset = host.getQueryData<string>(SHARED);
  const hostMutationKept = host
    .getMutationCache()
    .getAll()
    .some((each) => each === (hostMutation as object));
  host.setQueryData(SHARED, "host data");
  host.setQueryData(["host", "only"], "host data");
  // What it does when the page is uncovered.
  await ui.invalidateQueries();
  const hostInvalidated =
    host.getQueryCache().find({ queryKey: ["host", "only"] })?.state
      .isInvalidated ?? true;
  // What the console's `dispose` does when it unmounts.
  await ui.cancelQueries();
  ui.clear();
  off();
  return {
    hostDataAfterWrite,
    hostDataAfterReset,
    hostMutationKept,
    hostInvalidated,
    hostEventsSeen,
    hostQueryKept: host.getQueryData<string>(["host", "only"]) === "host data",
    hostMutationKeptAtEnd: host
      .getMutationCache()
      .getAll()
      .some((each) => each === (hostMutation as object)),
  };
}

describe("an embedded console on the host's query client", () => {
  it("keeps its queries and mutations in the host's caches, its key apart from the host's", () => {
    const host = new QueryClient();
    const ui = hostQueryClient(host, {}, "jobs");
    host.setQueryData(SHARED, "host data");
    ui.setQueryData(SHARED, "ui data");
    const mutation = ui
      .getMutationCache()
      .build(ui, { mutationFn: () => Promise.resolve("done") });
    expect(host.getQueryData<string>(SHARED)).toBe("host data");
    expect(ui.getQueryData<string>(SHARED)).toBe("ui data");
    // One cache, the host's: both entries are in it, the console sees its own.
    expect(host.getQueryCache().getAll()).toHaveLength(2);
    expect(ui.getQueryCache().getAll()).toHaveLength(1);
    expect(host.getMutationCache().getAll() as object[]).toContain(mutation);
    expect(ui.getQueryCache().getAll()[0]?.queryHash).toStartWith(
      "@bunnery/ui:jobs:",
    );
  });

  it("touches only its own when it resets, invalidates, listens and is emptied", async () => {
    const host = new QueryClient();
    const outcome = await exercise(host, hostQueryClient(host, {}, "security"));
    expect(outcome).toEqual({
      hostDataAfterWrite: "host data",
      hostDataAfterReset: "host data",
      hostMutationKept: true,
      hostInvalidated: false,
      hostEventsSeen: 0,
      hostQueryKept: true,
      hostMutationKeptAtEnd: true,
    });
  });

  it("negative control: the same steps on the host's client itself reach the host's", async () => {
    const host = new QueryClient();
    const outcome = await exercise(host, host);
    expect(outcome.hostDataAfterWrite).toBe("ui data");
    expect(outcome.hostDataAfterReset).toBeUndefined();
    expect(outcome.hostMutationKept).toBe(false);
    expect(outcome.hostInvalidated).toBe(true);
    expect(outcome.hostEventsSeen).toBeGreaterThan(0);
    expect(outcome.hostQueryKept).toBe(false);
  });

  it("keeps two consoles on one host apart", () => {
    const host = new QueryClient();
    const first = hostQueryClient(host, {}, "jobs");
    const second = hostQueryClient(host, {}, "jobs");
    first.setQueryData(SHARED, "first");
    second.setQueryData(SHARED, "second");
    first.clear();
    expect(second.getQueryData<string>(SHARED)).toBe("second");
    expect(first.getQueryData<string>(SHARED)).toBeUndefined();
  });

  it("uses the console's defaults, not the host's", () => {
    const host = new QueryClient({
      defaultOptions: { queries: { staleTime: 60_000 } },
    });
    const ui = hostQueryClient(host, { queries: { staleTime: 2_000 } }, "jobs");
    expect(ui.getDefaultOptions().queries?.staleTime).toBe(2_000);
    expect(host.getDefaultOptions().queries?.staleTime).toBe(60_000);
  });

  it("refuses a queryClient that is not a QueryClient, naming the component", () => {
    expect(() => checkHostQueryClient(undefined, "JobsConsole")).not.toThrow();
    expect(() =>
      checkHostQueryClient(new QueryClient(), "JobsConsole"),
    ).not.toThrow();
    for (const bad of [null, {}, "client", { getQueryCache: () => null }]) {
      expect(() => checkHostQueryClient(bad, "SecurityConsole")).toThrow(
        new TypeError(
          "SecurityConsole: queryClient must be a TanStack Query QueryClient",
        ),
      );
    }
  });
});
