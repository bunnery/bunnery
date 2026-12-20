/**
 * The `"raw"` codec answers each read a `Uint8Array` of its own: the memory
 * driver keeps an entry's bytes in process, so a value answered as a view of
 * them would let a caller change what is stored, and what every later read
 * sees.
 */
import { describe, expect, test } from "bun:test";
import { createCache, memoryDriver } from "../../lib/index";
import { makeCache } from "../helpers";

describe('codec: "raw" reads', () => {
  test("changing a value read does not change what is stored", async () => {
    const { cache } = makeCache({ codec: "raw" });
    await cache.set("k", new Uint8Array([1, 2, 3]));
    const first = (await cache.get("k")) as Uint8Array;
    first[1] = 77;
    const second = (await cache.get("k")) as Uint8Array;
    expect([...second]).toEqual([1, 2, 3]);
    expect(second.buffer).not.toBe(first.buffer);
    await cache.close();
  });

  test("changing the value after set does not change what is stored", async () => {
    const { cache } = makeCache({ codec: "raw" });
    const mine = new Uint8Array([1, 2, 3]);
    await cache.set("k", mine);
    mine[0] = 99;
    expect([...((await cache.get("k")) as Uint8Array)]).toEqual([1, 2, 3]);
    await cache.close();
  });

  test("each read of getMany and getOrSet answers its own bytes", async () => {
    const { cache } = makeCache({ codec: "raw" });
    await cache.set("a", new Uint8Array([4, 5]));
    const [a] = (await cache.getMany(["a"])) as Uint8Array[];
    a[0] = 0;
    const loaded = (await cache.getOrSet(
      "a",
      () => new Uint8Array([9]),
    )) as Uint8Array;
    expect([...loaded]).toEqual([4, 5]);
    loaded[1] = 0;
    expect([...((await cache.get("a")) as Uint8Array)]).toEqual([4, 5]);
    await cache.close();
  });

  test("the bytes answered are exactly the entry's, whatever the driver kept around them", async () => {
    const cache = createCache({
      driver: memoryDriver(),
      sweepInterval: 0,
      codec: "raw",
    });
    await cache.set("k", new Uint8Array([7, 8, 9]));
    const value = (await cache.get("k")) as Uint8Array;
    expect(value.byteOffset).toBe(0);
    expect(value.buffer.byteLength).toBe(3);
    await cache.close();
  });

  test("a string still reads back as a string", async () => {
    const { cache } = makeCache({ codec: "raw" });
    await cache.set("t", "hello");
    expect(await cache.get("t")).toBe("hello");
    await cache.close();
  });
});
