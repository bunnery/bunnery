/**
 * @bunnery/cache's `idempotency()` inside `encryptedRoute()`: the retry of a
 * sealed request (sealed afresh, so its bytes differ) is the same request to
 * the fingerprint, and its replay is sealed afresh too, opening to the first
 * answer's plaintext. Mounted outside, the control, it captures what it can
 * never replay.
 */
import { describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { createCache, memoryDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { encryptedRoute } from "../lib/http";
import { isSealed, json, makeApp } from "./httpHelpers";

/** `json(value)` with an idempotency key. */
function keyed(value: unknown, key: string): RequestInit {
  const init = json(value);
  return {
    ...init,
    headers: {
      ...(init.headers as Record<string, string>),
      "Idempotency-Key": key,
    },
  };
}

describe("idempotency() inside encryptedRoute()", () => {
  it("replays a retry, sealed afresh, opening to the first answer", async () => {
    const app = makeApp();
    const cache = createCache({ driver: memoryDriver(), sweepInterval: 0 });
    let runs = 0;
    app.adapter.post(
      "/pay",
      idempotency(cache, { scope: "global" }),
      (req, res) => {
        runs++;
        res
          .status(201)
          .json({ run: runs, paid: (req.body as { n: number }).n });
      },
    );
    const first = await app.call("/pay", keyed({ n: 5 }, "order-1"));
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ run: 1, paid: 5 });
    await Bun.sleep(20);
    const retry = await app.call("/pay", keyed({ n: 5 }, "order-1"));
    expect(retry.encrypted).toBe(true);
    expect(retry.status).toBe(201);
    expect(retry.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await retry.json()).toEqual({ run: 1, paid: 5 });
    expect(runs).toBe(1);
    const [one, two] = app.wire;
    // Each request and each reply sealed with its own keys: no bytes repeat.
    expect(Buffer.from(one.sent).equals(Buffer.from(two.sent))).toBe(false);
    expect(
      Buffer.from(await one.received).equals(Buffer.from(await two.received)),
    ).toBe(false);
    expect(isSealed(two.replyHeaders)).toBe(true);
  });

  it("a retry with another plaintext body is 422, sealed", async () => {
    const app = makeApp();
    const cache = createCache({ driver: memoryDriver(), sweepInterval: 0 });
    app.adapter.post(
      "/pay",
      idempotency(cache, { scope: "global" }),
      (_req, res) => {
        res.status(201).json({ ok: true });
      },
    );
    await app.call("/pay", keyed({ n: 5 }, "order-2"));
    await Bun.sleep(20);
    const other = await app.call("/pay", keyed({ n: 6 }, "order-2"));
    expect(other.encrypted).toBe(true);
    expect(other.status).toBe(422);
    expect(((await other.json()) as { code: string }).code).toBe(
      "idempotency-key-reused",
    );
  });

  it("the control: mounted outside encryptedRoute(), it sees only ciphertext, and a retry is never a replay", async () => {
    const app = makeApp(null);
    const cache = createCache({ driver: memoryDriver(), sweepInterval: 0 });
    app.adapter.use(idempotency(cache, { scope: "global" }));
    app.adapter.use(encryptedRoute(app.decryptor));
    let runs = 0;
    app.adapter.post("/pay", (_req, res) => {
      runs++;
      res.status(201).json({ ok: true });
    });
    expect((await app.call("/pay", keyed({ n: 5 }, "order-3"))).status).toBe(
      201,
    );
    await Bun.sleep(20);
    const retry = await app
      .call("/pay", keyed({ n: 5 }, "order-3"))
      .catch((error: unknown) => error);
    // Sealed afresh, the same request is another body to it: 422, in clear.
    expect(retry instanceof Response ? retry.status : 422).toBe(422);
    expect(app.wire[1]?.status).toBe(422);
    expect(runs).toBe(1);
  });
});
