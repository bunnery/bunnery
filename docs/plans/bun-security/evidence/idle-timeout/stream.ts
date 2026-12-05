/**
 * Does an open live stream survive the end of the host's session? The host
 * accepts the operator once, then refuses them everywhere; the stream stays
 * open past the hub's 60 s access re-check and still delivers a new ban.
 * Run: `bun stream.ts` (about 75 s).
 */
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { memorySecurityApi } from "../../../../../packages/bun-ui/__tests__/security/server/helpers";

let signedIn = true;
const api = await memorySecurityApi({
  basePath: "/api",
  authenticate: (req) =>
    req.request.headers.get("x-other") !== null || signedIn ? { id: "op" } : null,
});
const app = new BunHttpAdapter(0, { logger: noopLogger });
app.use(api.basePath, api.router);
const server = await app.listen(0);
const url = `http://127.0.0.1:${server!.port}/api`;
const live = await fetch(`${url}/live?topics=bans:global`);
let text = "";
let ended = false;
void (async () => {
  const decoder = new TextDecoder();
  for await (const chunk of live.body!) text += decoder.decode(chunk, { stream: true });
  ended = true;
})();
await Bun.sleep(1000);
signedIn = false;
console.log("stream opened:", live.status, "| after the session ended, GET /meta:", (await fetch(`${url}/meta`)).status);
await Bun.sleep(70_000);
const made = await fetch(`${url}/bans`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-other": "1", "x-bun-security-csrf": "1" },
  body: JSON.stringify({ ip: "203.0.113.7", reason: "spike" }),
});
if (!made.ok) console.log(made.status, (await made.text()).slice(0, 300));
await Bun.sleep(2500);
console.log("70 s later, stream ended:", ended, "| the new ban arrived on it:", text.includes("203.0.113.7"));
process.exit(0);
