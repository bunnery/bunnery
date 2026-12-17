/**
 * `encryptRoutes()` against a served app, through the client an app makes
 * from its generated manifest. What goes over the socket is searched for the
 * markers, with a run without encryption as the control.
 */
import type { ClientConfig, RouteManifest } from "@bunnery/client";
import {
  createClient,
  HttpError,
  UnexpectedStatusError,
} from "@bunnery/client";
import { sse } from "@bunnery/client/sse";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { EncryptedResponse } from "../lib";
import { encryptRoutes } from "../lib/client";
import { memoryReplayStore } from "../lib/http";
import { pair } from "./helpers";
import type { Routes } from "./clientHelpers";
import {
  encryptorFor,
  makeShop,
  manifestOf,
  QUERY,
  REPLY,
  SECRET,
  tap,
} from "./clientHelpers";

/** Retries without a wait. */
const FAST = { baseMs: 1, maxMs: 1, jitter: 0 } as const;

/** A served shop, its manifest, what its socket carries, and a client of it. */
async function serve(encrypted: boolean) {
  const shop = makeShop(
    encrypted ? { replay: { store: memoryReplayStore() } } : null,
  );
  const manifest = await manifestOf(shop.router);
  await shop.adapter.listen(0);
  const wire = tap(shop.adapter.server!.port!);
  const api = createClient<Routes>({
    baseUrl: `${wire.origin}/v1`,
    manifest: manifest as RouteManifest<Routes>,
    retry: FAST,
    middleware: encrypted
      ? [encryptRoutes(encryptorFor(shop.publicKey), { manifest })]
      : [],
  } satisfies ClientConfig<Routes>);
  return { ...shop, manifest, wire, api };
}

type Served = Awaited<ReturnType<typeof serve>>;

/** Whether a result's reply was encrypted. */
const sealed = ({ response }: { response: Response }): boolean =>
  (response as EncryptedResponse).encrypted;

/** Every kind of call, with what each answered. */
async function callAll({ api }: Served) {
  const paid = await api.post("/payments/:id", {
    params: { id: "a b" },
    query: { note: QUERY },
    body: { card: SECRET },
  });
  const refused = await api.post("/payments/:id", {
    params: { id: "paid" },
    body: { card: SECRET },
  });
  const invalid = await api.post("/payments/:id", {
    params: { id: "1" },
    body: { card: "4" },
  });
  const me = await api.get("/me");
  const lines: unknown[] = [];
  const streamed = await api.get("/lines");
  if (streamed.ok)
    for await (const line of streamed.data as unknown as AsyncIterable<unknown>)
      lines.push(line);
  const uploaded = await api.post("/upload", {
    body: { title: SECRET },
    files: { scan: new File([SECRET.repeat(9_000)], `${SECRET}.txt`) },
  });
  const ticks: unknown[] = [];
  for await (const event of sse(api, "GET /events", {
    reconnect: { initialMs: 1 },
  })) {
    ticks.push([event.id, event.data]);
    if (ticks.length === 4) break;
  }
  return { paid, refused, invalid, me, streamed, lines, uploaded, ticks };
}

describe("a client made from the generated manifest", () => {
  let secured: Served;
  let plain: Served;
  beforeAll(async () => {
    [secured, plain] = await Promise.all([serve(true), serve(false)]);
  });
  afterAll(async () => {
    for (const { wire, adapter } of [secured, plain]) {
      wire.close();
      await adapter.close();
    }
  });

  it("the manifest marks the encrypted routes, and only those", () => {
    const marked = (manifest: object) =>
      Object.entries(manifest)
        .filter(([, facts]) => (facts as { encrypted?: boolean }).encrypted)
        .map(([key]) => key);
    expect(marked(secured.manifest)).toEqual([
      "PUT /cards/:id",
      "GET /events",
      "GET /lines",
      "GET /me",
      "POST /payments/:id",
      "POST /upload",
    ]);
    expect(Object.keys(secured.manifest)).toContain("POST /open");
    expect(marked(plain.manifest)).toEqual([]); // control
  });

  it("gives every call the answer it has without encryption, and nothing of it is on the wire", async () => {
    const mine = await callAll(secured);
    const theirs = await callAll(plain);
    /** A result as an app sees it. */
    const seen = (result: object) => {
      const { status, data, error } = result as Record<string, unknown>;
      return { status, data, error };
    };
    for (const name of [
      "paid",
      "refused",
      "invalid",
      "me",
      "uploaded",
    ] as const) {
      expect({ name, ...seen(mine[name]) }).toEqual({
        name,
        ...seen(theirs[name]),
      });
      expect({ name, sealed: sealed(mine[name]) }).toEqual({
        name,
        sealed: true,
      });
    }
    expect(seen(mine.paid)).toEqual({
      status: 200,
      data: { id: "a b", card: SECRET, reply: REPLY },
      error: undefined,
    });
    expect(seen(mine.refused)).toMatchObject({
      status: 409,
      error: { code: "PAID", reply: REPLY },
    });
    expect(mine.invalid.status).toBe(400);
    expect(mine.lines).toEqual([1, 2, 3].map((n) => ({ reply: REPLY, n })));
    expect(mine.lines).toEqual(theirs.lines);
    // The stream resumed after its end, from the last id: the header got through.
    expect(mine.ticks).toEqual(
      ["1", "2", "3", "4"].map((id) => [id, { reply: REPLY }]),
    );
    expect(mine.ticks).toEqual(theirs.ticks);
    expect(mine.uploaded).toMatchObject({
      data: { title: SECRET, name: `${SECRET}.txt`, size: 9_000 * 16 },
    });

    const wire = secured.wire.text();
    expect(wire).not.toContain(SECRET);
    expect(wire).not.toContain(REPLY);
    expect(wire).toContain(QUERY); // the search works, and the query is readable
    expect(wire.length).toBeGreaterThan(9_000 * 16); // and the upload was there
    expect(plain.wire.text()).toContain(SECRET); // control
    expect(plain.wire.text()).toContain(REPLY);
  }, 30_000);

  it("leaves the other routes as they were", async () => {
    const open = await secured.api.post("/open", {
      body: { text: "readable" },
    });
    expect(open).toMatchObject({ status: 200, data: { text: "readable" } });
    expect(sealed(open)).toBeUndefined();
    expect(secured.wire.text()).toContain("readable");
  });

  it("encrypts each retry afresh: the server, which refuses copies, takes them", async () => {
    const { api, failures, cards } = secured;
    failures.push(503, 503);
    cards.length = 0;
    const result = await api.put("/cards/:id", {
      params: { id: "1" },
      body: { card: SECRET },
    });
    expect(result).toMatchObject({ status: 200, data: { card: SECRET } });
    expect(cards).toEqual([SECRET, SECRET, SECRET]);
  });

  it("refuses a body over maxBytes once, and sends nothing", async () => {
    const { wire, publicKey, manifest, cards } = secured;
    const card = "4".repeat(100);
    const size = JSON.stringify({ card }).length;
    let attempts = 0;
    const put = (maxBytes: number) =>
      createClient<Routes>({
        baseUrl: `${wire.origin}/v1`,
        manifest: manifest as RouteManifest<Routes>,
        retry: FAST,
        middleware: [
          (_ctx, next) => {
            attempts++;
            return next();
          },
          encryptRoutes(encryptorFor(publicKey), { manifest, maxBytes }),
        ],
      }).put("/cards/:id", { params: { id: "1" }, body: { card } });
    cards.length = 0;
    const error = await put(size - 1).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(RangeError);
    expect([attempts, cards]).toEqual([1, []]);
    // Control: the same body, with one byte more allowed.
    expect(await put(size)).toMatchObject({ status: 200, data: { card } });
    expect(() =>
      encryptRoutes(encryptorFor(publicKey), { manifest, maxBytes: 0 }),
    ).toThrow("maxBytes must be a whole number");
  });

  it("refreshes a token after an encrypted 401, and asks again", async () => {
    const { wire, publicKey, manifest, failures } = secured;
    let refreshed = 0;
    const api = createClient<Routes>({
      baseUrl: `${wire.origin}/v1`,
      manifest: manifest as RouteManifest<Routes>,
      auth: {
        token: "old",
        refresh: () => Promise.resolve(`new${refreshed++}`),
      },
      middleware: [encryptRoutes(encryptorFor(publicKey), { manifest })],
    });
    failures.push(401);
    expect(await api.get("/me")).toMatchObject({ data: { reply: REPLY } });
    expect(refreshed).toBe(1);
  });

  it("throws the client's own errors, with what the encrypted reply says", async () => {
    const { wire, publicKey, manifest } = secured;
    const api = createClient<Routes, { throwOnError: true }>({
      baseUrl: `${wire.origin}/v1`,
      throwOnError: true,
      manifest: manifest as RouteManifest<Routes>,
      middleware: [encryptRoutes(encryptorFor(publicKey), { manifest })],
    });
    const error = await api
      .post("/payments/:id", { params: { id: "paid" }, body: { card: SECRET } })
      .then(
        () => undefined,
        (reason: unknown) => reason,
      );
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).error).toEqual({ code: "PAID", reply: REPLY });
    expect(sealed(error as HttpError)).toBe(true);
    expect(String(error)).not.toContain(REPLY);

    // A server with another key: its refusal is a status the route did not declare.
    const other = createClient<Routes>({
      baseUrl: `${wire.origin}/v1`,
      manifest: manifest as RouteManifest<Routes>,
      middleware: [
        encryptRoutes(encryptorFor(pair("other").publicKey), { manifest }),
      ],
    });
    const refusal = await other
      .post("/payments/:id", { params: { id: "1" }, body: { card: SECRET } })
      .then(undefined, (reason: unknown) => reason);
    expect(refusal).toBeInstanceOf(UnexpectedStatusError);
    const { response } = refusal as UnexpectedStatusError;
    expect([response.status, sealed({ response })]).toEqual([422, false]);
  });
});
