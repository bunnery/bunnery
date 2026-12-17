/** What the tests of `./client` share: a shop with some encrypted routes, served, and everything that goes over its socket. */
import type { Socket } from "bun";
import type { EncryptedRouteOptions } from "../lib/http";
import type { Encryptor } from "../lib";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunHttpAdapter, BunRouter, sse, validate } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { generateRoutes } from "@bunnery/client/codegen";
import { z } from "zod";
import { createEncryptor } from "../lib";
import { encryptedRoute } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { pair } from "./helpers";

/** What the visitor sends, what the server answers, and what is in a query: readable on the way. */
export const SECRET = "marker-4242-4242";
export const REPLY = "marker-of-the-reply";
export const QUERY = "marker-of-the-query";

/** The shop's routes, as `bun-client generate` types them. */
export interface Routes {
  "POST /payments/:id": {
    operationId: "pay";
    params: { id: string };
    query: { note?: string };
    body: { card: string };
    responses: {
      200: { id: string; card: string; reply: string };
      400: { code: string };
      409: { code: "PAID"; reply: string };
    };
  };
  "PUT /cards/:id": {
    params: { id: string };
    body: { card: string };
    responses: { 200: { card: string } };
  };
  "GET /me": { responses: { 200: { reply: string }; 401: { code: string } } };
  "GET /events": {
    responses: { 200: undefined };
    stream: "sse";
    events: { tick: { reply: string } };
  };
  "GET /lines": { responses: { 200: { reply: string; n: number } } };
  "POST /upload": {
    body: { title: string };
    files: { scan: Blob };
    responses: { 200: { title: string; name: string; size: number } };
  };
  "POST /open": {
    body: { text: string };
    responses: { 200: { text: string } };
  };
}

/** The manifest of those routes, as the client takes it. */
export type Manifest = {
  readonly [K in keyof Routes]?: {
    readonly statuses?: readonly never[];
    readonly encrypted?: boolean;
  };
};

/** The shop: routes under `/v1`, all encrypted but `/open`, unless `options` is `null`. */
export function makeShop(options: EncryptedRouteOptions | null = {}) {
  const keys = pair();
  const decryptor = createDecryptor({ keys: keys.privateKey });
  const secured =
    options === null
      ? (_req: unknown, _res: unknown, next: () => void) => next()
      : encryptedRoute(decryptor, options);
  /** The cards the server has read, in order. */
  const cards: string[] = [];
  /** The statuses to answer next, in place of a `/cards` reply. */
  const failures: number[] = [];
  const router = new BunRouter();
  router.post(
    "/open",
    validate({ body: z.object({ text: z.string() }) }),
    (req, res) => {
      res.json({ text: req.body.text });
    },
  );
  router.use(secured);
  router.post(
    "/payments/:id",
    validate(
      {
        body: z.object({ card: z.string().min(5) }),
        query: z.object({ note: z.string().optional() }),
      },
      {
        responses: {
          200: z.object({
            id: z.string(),
            card: z.string(),
            reply: z.string(),
          }),
          400: z.object({ code: z.string() }),
          409: z.object({ code: z.literal("PAID"), reply: z.string() }),
        },
      },
    ),
    (req, res) => {
      cards.push(req.body.card);
      if (req.params.id === "paid")
        res.status(409).json({ code: "PAID", reply: REPLY });
      else res.json({ id: req.params.id, card: req.body.card, reply: REPLY });
    },
  );
  router.put(
    "/cards/:id",
    validate({ body: z.object({ card: z.string() }) }),
    (req, res) => {
      cards.push(req.body.card);
      const status = failures.shift();
      if (status === undefined) res.json({ card: req.body.card });
      else res.status(status).json({ code: "BUSY" });
    },
  );
  router.get("/me", (_req, res) => {
    const status = failures.shift();
    if (status === undefined) res.json({ reply: REPLY });
    else res.status(status).json({ code: "SIGNED_OUT" });
  });
  router.get(
    "/events",
    validate(
      {},
      { responses: { 200: sse({ tick: z.object({ reply: z.string() }) }) } },
    ),
    async (req, res) => {
      res.type("text/event-stream");
      const from = Number(req.getHeader("last-event-id") ?? 0);
      for (let n = from + 1; n <= from + 2; n++)
        res.write(`id: ${n}\nevent: tick\ndata: {"reply":"${REPLY}"}\n\n`);
      await res.end();
    },
  );
  router.get("/lines", async (_req, res) => {
    res.type("application/x-ndjson");
    for (const n of [1, 2, 3]) {
      res.write(`${JSON.stringify({ reply: REPLY, n })}\n`);
      await Bun.sleep(1);
    }
    await res.end();
  });
  router.post("/upload", async (req, res) => {
    const { fields, files } = await req.getMultiParts({});
    const [file] = [...files.keys()];
    res.json({
      title: fields.title,
      name: file.filename,
      size: file.file.length,
    });
  });
  const adapter = new BunHttpAdapter(0);
  adapter.use("/v1", router);
  return { ...keys, adapter, router, cards, failures };
}

/** The manifest `bun-client generate` writes for `router`, imported as an app does. */
export async function manifestOf(router: BunRouter): Promise<Manifest> {
  const { document } = generateOpenApi(router, { title: "shop", version: "1" });
  const { code } = generateRoutes(
    document as unknown as Record<string, unknown>,
  );
  const folder = mkdtempSync(join(tmpdir(), "bunnery-encryption-client-"));
  try {
    const file = join(folder, "api.gen.ts");
    await Bun.write(file, code);
    const { manifest } = (await import(file)) as { manifest: Manifest };
    return manifest;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** A proxy in front of `port` that keeps every byte of both directions, as whoever is on the way sees them. */
export function tap(port: number) {
  const seen: Buffer[] = [];
  interface Pair {
    /** The other side's socket, once connected. */
    other?: Socket<Pair>;
    /** What arrived before that. */
    waiting: Buffer[];
  }
  const handlers = {
    data({ data }: Socket<Pair>, chunk: Buffer) {
      seen.push(Buffer.from(chunk));
      if (data.other === undefined) data.waiting.push(Buffer.from(chunk));
      else data.other.write(chunk);
    },
    close({ data }: Socket<Pair>) {
      data.other?.end();
    },
  };
  const listener = Bun.listen<Pair>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      ...handlers,
      open(client) {
        client.data = { waiting: [] };
        void Bun.connect<Pair>({
          hostname: "127.0.0.1",
          port,
          data: { other: client, waiting: [] },
          socket: handlers,
        }).then((server) => {
          client.data.other = server;
          for (const chunk of client.data.waiting) server.write(chunk);
        });
      },
    },
  });
  return {
    origin: `http://127.0.0.1:${listener.port}`,
    /** What went over the socket so far, every ASCII run readable. */
    text: () => Buffer.concat(seen).toString("latin1"),
    close: () => listener.stop(true),
  };
}

/** An encryptor for `publicKey`. */
export function encryptorFor(publicKey: string): Encryptor {
  return createEncryptor({ publicKeys: publicKey });
}
