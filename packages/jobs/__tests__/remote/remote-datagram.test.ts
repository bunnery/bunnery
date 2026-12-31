import { describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import { subtleHmacSha256 } from "../../lib/remote/mac";
import {
  PACKET_WINDOW,
  PacketWindow,
  resetToken,
  sameToken,
} from "../../lib/remote/protocol/datagram";

/**
 * The datagram rules of the binary frame: the 1,024-packet replay window
 * (held to a plain model over random arrivals, seed printed) and the
 * stateless-reset token (held to `node:crypto` computed by hand).
 */

/** The window's rule, written the slow and obvious way. */
class ModelWindow {
  readonly seen = new Set<number>();
  highest = -1;

  accept(pn: number): boolean {
    if (pn > this.highest) {
      this.highest = pn;
      this.seen.add(pn);
      return true;
    }
    if (this.highest - pn >= PACKET_WINDOW || this.seen.has(pn)) {
      return false;
    }
    this.seen.add(pn);
    return true;
  }
}

/** A small seeded generator (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe("PacketWindow", () => {
  it("accepts each packet number once, in any order inside the window", () => {
    const window = new PacketWindow();
    expect(window.highest()).toBe(-1);
    expect(window.accept(5)).toBe(true);
    expect(window.accept(5)).toBe(false);
    expect(window.accept(3)).toBe(true);
    expect(window.accept(3)).toBe(false);
    expect(window.accept(0)).toBe(true);
    expect(window.highest()).toBe(5);
    expect(window.accept(5 + PACKET_WINDOW)).toBe(true);
    // 5 is now exactly the window's width below: out.
    expect(window.accept(5)).toBe(false);
    expect(window.accept(6)).toBe(true);
    expect(window.accept(6)).toBe(false);
  });

  it("drops what falls below the window, and refuses what is not a packet number", () => {
    const window = new PacketWindow();
    expect(window.accept(10_000)).toBe(true);
    expect(window.accept(10_000 - PACKET_WINDOW)).toBe(false);
    expect(window.accept(10_000 - PACKET_WINDOW + 1)).toBe(true);
    for (const bad of [-1, 1.5, Number.NaN, 2 ** 53]) {
      expect({ bad, accepted: window.accept(bad) }).toEqual({
        bad,
        accepted: false,
      });
    }
  });

  it("forgets a slot the window moved past: a far jump clears everything", () => {
    const window = new PacketWindow();
    for (let pn = 0; pn < PACKET_WINDOW; pn++) {
      expect(window.accept(pn)).toBe(true);
    }
    const far = 5 * PACKET_WINDOW + 17;
    expect(window.accept(far)).toBe(true);
    // Every slot reused by the new window is free again.
    expect(window.accept(far - 1)).toBe(true);
    expect(window.accept(far - PACKET_WINDOW + 1)).toBe(true);
    expect(window.accept(far - PACKET_WINDOW + 1)).toBe(false);
  });

  it("agrees with the plain model over random arrivals", () => {
    const seed =
      Number(process.env.DATAGRAM_FUZZ_SEED) ||
      Math.floor(Math.random() * 2 ** 31);
    // eslint-disable-next-line no-console -- the seed is the reproduction
    console.log(`PacketWindow fuzz seed ${seed} (DATAGRAM_FUZZ_SEED=${seed})`);
    const next = random(seed);
    const window = new PacketWindow();
    const model = new ModelWindow();
    let base = 0;
    for (let step = 0; step < 50_000; step++) {
      const roll = next();
      // Mostly near the front, some reordering behind it, some long jumps
      // and some replays from far back.
      const pn =
        roll < 0.6
          ? base + Math.floor(next() * 8)
          : roll < 0.9
            ? Math.max(0, base - Math.floor(next() * (PACKET_WINDOW + 64)))
            : roll < 0.97
              ? base + Math.floor(next() * 3 * PACKET_WINDOW)
              : Math.floor(next() * (base + 1));
      base = Math.max(base, pn);
      const got = window.accept(pn);
      const want = model.accept(pn);
      if (got !== want) {
        throw new Error(
          `seed ${seed}, step ${step}: pn ${pn} accepted ${got}, the model says ${want}`,
        );
      }
    }
    expect(window.highest()).toBe(model.highest);
  });
});

describe("resetToken", () => {
  const key = new TextEncoder().encode("test-secret-0123456789abcdefghij");
  const connId = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);

  it('is HMAC-SHA256(key, "reset" LF connId), its first 16 bytes, with either MAC', async () => {
    const expected = new Uint8Array(
      createHmac("sha256", key)
        .update(
          new Uint8Array([...new TextEncoder().encode("reset\n"), ...connId]),
        )
        .digest(),
    ).slice(0, 16);
    const node = await resetToken(nodeHmacSha256, key, connId);
    const subtle = await resetToken(subtleHmacSha256, key, connId);
    expect(node).toEqual(expected);
    expect(subtle).toEqual(expected);
    expect(sameToken(node, subtle)).toBe(true);
  });

  it("differs per connection id and per key, and needs an 8-byte id (the controls)", async () => {
    const one = await resetToken(nodeHmacSha256, key, connId);
    const otherId = await resetToken(
      nodeHmacSha256,
      key,
      Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 9]),
    );
    const otherKey = await resetToken(
      nodeHmacSha256,
      new TextEncoder().encode("wrong-secret-0123456789abcdefghi"),
      connId,
    );
    expect(sameToken(one, otherId)).toBe(false);
    expect(sameToken(one, otherKey)).toBe(false);
    expect(sameToken(one, one.slice(0, 15))).toBe(false);
    await expect(
      resetToken(nodeHmacSha256, key, new Uint8Array(7)),
    ).rejects.toThrow("connId is 8 bytes");
  });
});
