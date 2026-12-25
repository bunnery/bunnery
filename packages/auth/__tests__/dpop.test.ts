/**
 * `dpopReplayStore()`: @bunnery/signatures' replay stores as better-auth's
 * `DpopReplayStore`, so better-auth's `verifyDpopProof` and the app's own
 * checks keep used proofs in one store.
 *
 * Interop on the real thing: proofs made by @bunnery/signatures'
 * `createDpopProof`, checked by better-auth's `verifyDpopProof` with the
 * adapted store. A proof is accepted once and its copy refused; two adapters
 * over one cache-backed store share what they saw; a store that fails
 * refuses the proof; and the keys better-auth claims never meet the app's.
 */
import { describe, expect, it } from "bun:test";
import { verifyDpopProof } from "@better-auth/core/oauth2";
import { createCache, memoryDriver } from "@bunnery/cache";
import { createDpopProof } from "@bunnery/signatures";
import { memoryReplayStore, replayStore } from "@bunnery/signatures/server";
import { dpopReplayStore } from "../lib/index";

const URL_ = "https://api.example.test/partner/orders";

/** A fresh Ed25519 key pair, as a partner's client holds one. */
const keyPair = () =>
  crypto.subtle.generateKey({ name: "Ed25519" }, false, [
    "sign",
    "verify",
  ]) as Promise<CryptoKeyPair>;

/** A proof for one `POST` to {@link URL_}. */
const proofFor = async (key: CryptoKeyPair) =>
  createDpopProof({ key, method: "POST", url: URL_ });

/** A store that records every claim it is asked for. */
function recording() {
  const claims: { id: string; ttlMs: number }[] = [];
  const inner = memoryReplayStore();
  return {
    claims,
    store: {
      claim: (id: string, ttlMs: number) => {
        claims.push({ id, ttlMs });
        return inner.claim(id, ttlMs);
      },
    },
  };
}

describe("dpopReplayStore()", () => {
  it("lets better-auth accept a proof once and refuse its copy", async () => {
    const replay = dpopReplayStore(memoryReplayStore());
    const proof = await proofFor(await keyPair());
    const first = await verifyDpopProof({
      proofJwt: proof,
      method: "POST",
      url: URL_,
      replayStore: replay,
    });
    expect(first.jti).toBeString();
    await expect(
      verifyDpopProof({
        proofJwt: proof,
        method: "POST",
        url: URL_,
        replayStore: replay,
      }),
    ).rejects.toThrow("DPoP proof jti has already been used");
  });

  it("the control: without a replay store, better-auth accepts the copy too", async () => {
    const proof = await proofFor(await keyPair());
    for (let n = 0; n < 2; n++)
      await verifyDpopProof({ proofJwt: proof, method: "POST", url: URL_ });
  });

  it("claims better-auth's key under its own prefix, until the proof's expiry", async () => {
    const { claims, store } = recording();
    const replay = dpopReplayStore(store);
    const proof = await proofFor(await keyPair());
    const nowSeconds = Math.floor(Date.now() / 1000);
    const verified = await verifyDpopProof({
      proofJwt: proof,
      method: "POST",
      url: URL_,
      replayStore: replay,
      nowSeconds,
    });
    expect(claims).toHaveLength(1);
    expect(claims[0].id).toBe(`dpop:better-auth:${verified.replayKey}`);
    // Held for the proof's window, as better-auth works it out.
    expect(claims[0].ttlMs).toBe(
      verified.expiresAt.getTime() - nowSeconds * 1000,
    );
    expect(claims[0].ttlMs).toBeGreaterThan(0);
  });

  it("measures the time left on better-auth's clock, and holds a closed window a second", async () => {
    const { claims, store } = recording();
    const replay = dpopReplayStore(store);
    const now = new Date("2026-12-24T12:00:00Z");
    await replay.reserve({
      key: "k1",
      expiresAt: new Date(now.getTime() + 30_000),
      now,
    });
    await replay.reserve({
      key: "k2",
      expiresAt: new Date(now.getTime() - 5_000),
      now,
    });
    await replay.reserve({ key: "k3", expiresAt: new Date(Number.NaN), now });
    expect(claims.map((claim) => claim.ttlMs)).toEqual([30_000, 1000, 1000]);
    expect(await replay.reserve({ key: "k1", expiresAt: now, now })).toBe(
      false,
    );
  });

  it("shares one cache-backed store between two adapters, as two processes would", async () => {
    const cache = createCache({ driver: memoryDriver(), sweepInterval: 0 });
    const one = dpopReplayStore(replayStore(cache));
    const two = dpopReplayStore(replayStore(cache));
    const proof = await proofFor(await keyPair());
    await verifyDpopProof({
      proofJwt: proof,
      method: "POST",
      url: URL_,
      replayStore: one,
    });
    await expect(
      verifyDpopProof({
        proofJwt: proof,
        method: "POST",
        url: URL_,
        replayStore: two,
      }),
    ).rejects.toThrow("DPoP proof jti has already been used");
    await cache.close();
  });

  it("keeps better-auth's keys apart from the app's own claims in the same store", async () => {
    const shared = memoryReplayStore();
    const proof = await proofFor(await keyPair());
    const verified = await verifyDpopProof({
      proofJwt: proof,
      method: "POST",
      url: URL_,
      replayStore: dpopReplayStore(shared),
    });
    // The app's own check of the same proof claims its own kind of key.
    expect(await shared.claim(`dpop:billing:${verified.jti}`, 60_000)).toBe(
      true,
    );
    expect(await shared.claim(verified.replayKey, 60_000)).toBe(true);
  });

  it("refuses the proof when the store fails, never lets it through", async () => {
    const down = {
      claim: async (): Promise<boolean> => {
        throw new Error("replay backend unreachable");
      },
    };
    const proof = await proofFor(await keyPair());
    await expect(
      verifyDpopProof({
        proofJwt: proof,
        method: "POST",
        url: URL_,
        replayStore: dpopReplayStore(down),
      }),
    ).rejects.toThrow("replay backend unreachable");
    const full = memoryReplayStore({ max: 1 });
    await full.claim("held", 60_000);
    await expect(
      verifyDpopProof({
        proofJwt: proof,
        method: "POST",
        url: URL_,
        replayStore: dpopReplayStore(full),
      }),
    ).rejects.toThrow("the replay store is full");
  });

  it("refuses something that is not a replay store", () => {
    for (const bad of [undefined, null, {}, { claim: "yes" }])
      expect(() =>
        dpopReplayStore(
          bad as unknown as Parameters<typeof dpopReplayStore>[0],
        ),
      ).toThrow(
        new TypeError(
          "dpopReplayStore(store): store must be a replay store with a claim(id, ttlMs) function, such as replayStore(cache) from @bunnery/signatures/server",
        ),
      );
  });
});
