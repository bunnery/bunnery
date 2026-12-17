import { BunRouter } from "../../../../packages/common/lib/index";
import { exportS, gopen, gseal, keyPair, nonceAt, recv, send } from "./node-crypto";
const kp = keyPair(), I = new TextEncoder().encode("app"), E = new Uint8Array(0);
const form = new FormData(); form.append("title", "cv"); form.append("doc", new File([new Uint8Array(200000).fill(7)], "cv.pdf", { type: "application/pdf" }));
const inner = new Response(form); const type = inner.headers.get("content-type")!; const bytes = new Uint8Array(await inner.arrayBuffer());
const c = send(kp.raw, I); const wire = Buffer.concat([c.enc, gseal(c.key, nonceAt(c.nonce, 0), E, bytes)]);
const r = new BunRouter(); const out: any = {};
r.post("/up", async (req: any, res: any, next: any) => { const raw = req.buffer; const k = recv(kp, raw.subarray(0, 32), I); const p = Buffer.from(gopen(k.key, nonceAt(k.nonce, 0), E, raw.subarray(32)));
  // today's only route: private fields
  req._buffer = p; const before = req.getHeader("content-type"); try { req.headersObj.set("content-type", type); } catch (e: any) { out.setHeader = e.message; } out.headerNow = [before, req.getHeader("content-type")?.slice(0, 30)];
  try { const m = await req.getMultiParts({}); out.files = [...m.files.keys()].map((f: any) => [f.fieldname ?? f.name, f.filename ?? f.originalname, f.size ?? f.buffer?.length, Object.keys(f)]); out.fields = m.fields; } catch (e: any) { out.err = e.message; } next(); },
  (req: any, res: any) => res.json({ bodyType: typeof req.body, isBuf: Buffer.isBuffer(req.body) }));
const a = await r.fetch("/up", { method: "POST", headers: { "content-type": "application/vnd.bunnery.encrypted" }, body: wire }); console.log("MULTIPART", JSON.stringify({ ...out, handler: await a.json(), st: a.status }));
