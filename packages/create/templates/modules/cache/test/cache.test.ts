import { describe, expect, it } from "bun:test";
import { createApp } from "../src/app";
import { closeApp } from "../src/lifecycle";

describe("the cache", () => {
  it("works an answer out once, then answers from the cache", async () => {
    const app = await createApp();
    try {
      const first = await (await app.fetch("/squares/12")).json();
      expect(first).toMatchObject({ n: 12, square: 144 });
      await Bun.sleep(5);
      // The same computedAt: the second answer came from the cache.
      expect(await (await app.fetch("/squares/12")).json()).toEqual(first);
      // Another number is a key of its own.
      expect(await (await app.fetch("/squares/3")).json()).toMatchObject({
        square: 9,
      });
    } finally {
      await closeApp(app);
    }
  });

  it("answers 400 to a number it does not accept", async () => {
    const app = await createApp();
    try {
      expect((await app.fetch("/squares/-1")).status).toBe(400);
    } finally {
      await closeApp(app);
    }
  });
});
