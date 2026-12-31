import { expect, test } from "bun:test";
import { memoryDriver } from "@bunnery/cache";
import { fakeClock } from "@bunnery/cache/testing";
import { createSessionCache } from "./sessions";

const minute = 60_000;

// One clock for the driver and the cache, moved by hand.
function setUp() {
  const clock = fakeClock();
  const driver = memoryDriver({ now: clock.now });
  const cache = createSessionCache(driver, clock.now);
  return { clock, cache };
}

test("a session lasts 30 minutes", async () => {
  const { clock, cache } = setUp();
  await cache.set("session:ada", "Ada");

  clock.advance(29 * minute);
  expect(await cache.get("session:ada")).toBe("Ada");

  clock.advance(2 * minute);
  expect(await cache.get("session:ada")).toBeUndefined();
  await cache.close();
});

test("a stale session is served while it refreshes", async () => {
  const { clock, cache } = setUp();
  let loads = 0;
  const load = async () => `Ada, load ${(loads += 1)}`;

  await cache.getOrSet("session:ada", load);
  clock.advance(31 * minute); // stale, not yet gone

  const stale = await cache.getOrSet("session:ada", load);
  expect(stale).toBe("Ada, load 1");
  await Bun.sleep(10); // the refresh runs behind the answer
  expect(await cache.get("session:ada")).toBe("Ada, load 2");
  await cache.close();
});

test("past the stale window, it loads again", async () => {
  const { clock, cache } = setUp();
  await cache.set("session:ada", "old");
  clock.advance(36 * minute);

  const fresh = await cache.getOrSet("session:ada", async () => "new");
  expect(fresh).toBe("new");
  await cache.close();
});

test("signing out clears every session of a user", async () => {
  const { cache } = setUp();
  const tags = { tags: ["user:ada"] };
  await cache.set("session:ada-phone", "Ada", tags);
  await cache.set("session:ada-laptop", "Ada", tags);

  await cache.invalidateTags(["user:ada"]);
  expect(await cache.get("session:ada-phone")).toBeUndefined();
  expect(await cache.get("session:ada-laptop")).toBeUndefined();
  await cache.close();
});
