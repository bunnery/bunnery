
import { BunRouter, BunHttpAdapter, validate } from "../../../../packages/common/lib/index";
import { createClient } from "../../../../packages/client/lib/index";
import { z } from "zod";
import { exportS, gopen, gseal, keyPair, nonceAt, recv, send } from "./node-crypto";
const TYPE = "application/vnd.bunnery.encrypted", te = new TextEncoder(), INFO = te.encode("app"), E = new Uint8Array(0);
const kp = keyPair(); const log: any = {};
const replyKey = (c: any) => exportS(c, "response", 32);
let sawOnWire: string[] = [];
const clientMw = async (ctx: any, next: any) => {
  const body = new Uint8Array(await ctx.request.arrayBuffer()); const c = send(kp.raw, INFO);
  const head = te.encode(JSON.stringify({ m: ctx.method, p: new URL(ctx.request.url).pathname, t: ctx.request.headers.get("content-type") }));
  const pt = Buffer.concat([Buffer.from([head.length >> 8, head.length & 255]), head, body]);
  const h = new Headers(ctx.request.headers); h.set("content-type", TYPE);
  const wire = Buffer.concat([c.enc, gseal(c.key, nonceAt(c.nonce, 0), E, pt)]); sawOnWire.push(wire.toString("latin1"));
  ctx.request = new Request(ctx.request.url, { method: ctx.method, headers: h, body: wire });
  const r: Response = await next(); if (r.headers.get("content-type") !== TYPE) return r;
  const b = Buffer.from(await r.arrayBuffer()); sawOnWire.push(b.toString("latin1")); const p = gopen(replyKey(c), b.subarray(0, 12), E, b.subarray(12)); const n = p.readUInt16BE(0);
  const H = new Headers(r.headers); H.set("content-type", p.subarray(2, 2 + n).toString()); return new Response(p.subarray(2 + n), { status: r.status, headers: H });
};
const serverMw = (req: any, res: any, next: any) => {
  if (!req.is?.(TYPE) && req.getHeader("content-type") !== TYPE) return res.status(415).json({ code: "ENCRYPTION_REQUIRED" });
  const raw: Buffer = req.buffer ?? req.body; log.bodyBefore = raw?.constructor?.name; let c: any, p: Buffer;
  try { c = recv(kp, raw.subarray(0, 32), INFO); p = gopen(c.key, nonceAt(c.nonce, 0), E, raw.subarray(32)); } catch { return res.status(400).json({ code: "DECRYPTION_FAILED" }); }
  const n = p.readUInt16BE(0), head = JSON.parse(p.subarray(2, 2 + n).toString()); if (head.m !== req.method || head.p !== req.path) return res.status(400).json({ code: "WRONG_ROUTE" });
  req.body = JSON.parse(p.subarray(2 + n).toString());
  res.addResponseTransform({ transform: (response: Response, { body }: any) => {
    const t = response.headers.get("content-type") ?? ""; const src = typeof body === "string" ? Buffer.from(body) : body instanceof Uint8Array ? Buffer.from(body) : undefined; log.transformBody = src ? "sync bytes" : "stream";
    if (!src) return response; const iv = crypto.getRandomValues(new Uint8Array(12)), th = Buffer.from(t);
    const H = new Headers(response.headers); H.set("content-type", TYPE); H.delete("etag"); H.delete("content-length"); H.set("cache-control", "no-store");
    return new Response(Buffer.concat([iv, gseal(replyKey(c), iv, E, Buffer.concat([Buffer.from([th.length >> 8, th.length & 255]), th, src]))]), { status: response.status, headers: H });
  } }); next();
};
const Card = z.object({ card: z.string().min(4), n: z.number() });
for (const kind of ["router", "adapter"]) {
  const app: any = kind === "router" ? new BunRouter() : new BunHttpAdapter(); sawOnWire = [];
  app.post("/pay/:id", serverMw, validate({ body: Card }), (req: any, res: any) => res.json({ ok: req.body.card.slice(-4), id: req.params.id }));
  app.post("/plain/:id", (req: any, res: any) => res.json({ b: req.body }));
  app.use(((err: any, _q: any, res: any, _n: any) => res.status(err.status ?? 500).json({ e: err.message ?? "x", issues: err.issues })) as any);
  const api: any = createClient({ baseUrl: "http://localhost", fetch: (r: Request) => app.fetch(r), middleware: [clientMw] } as any);
  const go = async (o: any) => { const r: any = await api.request?.("POST /pay/:id", o) ?? await api["POST /pay/:id"]?.(o); return r; };
  log[kind] = { keys: Object.keys(api).slice(0, 8) };
  try { const r = await (api.call ?? api.request ?? api.fetch ?? api)("POST /pay/:id", { params: { id: "7" }, body: { card: "4242424242424242", n: 1 } }); log[kind].ok = [r.status, r.data]; const bad = await (api.call ?? api.request ?? api.fetch ?? api)("POST /pay/:id", { params: { id: "7" }, body: { card: "1", n: "SECRETVALUE" } }); log[kind].invalid = [bad.status, JSON.stringify(bad.error).slice(0, 160)]; } catch (e: any) { log[kind].err = e.message; }
  log[kind].leaks = sawOnWire.some((s) => s.includes("4242") || s.includes("SECRET") || s.includes("card")); log[kind].wires = sawOnWire.length;
  const plain = await app.fetch("/pay/7", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); log[kind].plainRefused = plain.status;
  // multipart: does replacing header+buffer re-enter the upload parser?
}
console.log(JSON.stringify(log, null, 1));
