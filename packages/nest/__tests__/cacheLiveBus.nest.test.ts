/**
 * `cacheLiveBus` from `@bunnery/nest/cache`: the re-export is
 * @bunnery/cache's own function, and the bus it makes carries a live publish
 * (`publishTags()`, which `@Invalidates` calls) onto the @bunnery/cache bus.
 * That @bunnery/cache stays off the package root is `packaging.test.ts`'s
 * (the `./cache` entry's `peers`).
 */
import { afterEach, describe, expect, it } from "bun:test";
import type { BusMessage, CacheBus } from "@bunnery/cache";
import * as fromCache from "@bunnery/cache/live";
import { connectLiveBus, publishTags } from "@bunnery/common/live";
import { resetLiveBus } from "@bunnery/common/lib/live/bus";
import { cacheLiveBus, DEFAULT_LIVE_NAMESPACE } from "../lib/cache/index";

afterEach(async () => {
  await resetLiveBus();
});

describe("cacheLiveBus from ./cache", () => {
  it("is bun-cache's own", () => {
    expect(cacheLiveBus).toBe(fromCache.cacheLiveBus);
    expect(DEFAULT_LIVE_NAMESPACE).toBe(fromCache.DEFAULT_LIVE_NAMESPACE);
  });

  it("carries a live publish onto the bun-cache bus", async () => {
    const published: BusMessage[] = [];
    const bus: CacheBus = {
      name: "scripted",
      publish: async (message) => {
        published.push(message);
      },
      subscribe: async () => async () => {},
      close: async () => {},
    };
    const connection = connectLiveBus(cacheLiveBus(bus));
    await connection.ready;
    publishTags(["user:1"]);
    for (let i = 0; i < 100 && published.length === 0; i++) await Bun.sleep(5);
    expect(published).toEqual([
      expect.objectContaining({
        type: "invalidate-tags",
        namespace: DEFAULT_LIVE_NAMESPACE,
        tags: ["user:1"],
      }),
    ]);
    await connection.close();
  });
});
