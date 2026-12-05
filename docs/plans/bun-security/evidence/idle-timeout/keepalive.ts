/** Does the security UI's own polling keep a better-auth session alive? A real UI, untouched, in headless Chrome. */
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { mountAuth } from "@kingsleyweb/bun-auth";
import { authOperator } from "@kingsleyweb/bun-auth/security";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memorySecurityApi } from "../../../../../packages/bun-ui/__tests__/security/server/helpers";
import { createSecurityUi } from "../../../../../packages/bun-ui/lib/security/securityUi";
import { DEFAULT_ENTRY } from "../../../../../packages/bun-ui/lib/security/assets";

const EXPIRES = 60, UPDATE_AGE = 5, RUN_S = 75;
const db: Record<string, any[]> = { user: [], session: [], account: [], verification: [], rateLimit: [] };
const app = new BunHttpAdapter(0, { logger: noopLogger });
const server = await app.listen(0);
const origin = `http://127.0.0.1:${server!.port}`;
const auth = betterAuth({
  baseURL: origin, secret: "x".repeat(40), database: memoryAdapter(db),
  emailAndPassword: { enabled: true }, rateLimit: { enabled: false }, logger: { disabled: true },
  session: { expiresIn: EXPIRES, updateAge: UPDATE_AGE },
});
mountAuth(app, auth);
const t0 = Date.now(); const at = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6);
const log: { t: string; path: string; status: number; cookie: boolean }[] = [];
let owner = "";
const operator = authOperator(auth);
const api = await memorySecurityApi({ basePath: "/sec-api", owners: undefined as never, authorize: () => true,
  authenticate: async (req) => { const o = await operator(req);
    log.push({ t: at(), path: req.originalUrl, status: o ? 200 : 401, cookie: /session_token/.test(req.request.headers.get("cookie") ?? "") }); return o; } });
app.use(api.basePath, api.router);
app.get("/blank", (_q, res) => { res.status(200).set("content-type", "text/html").send("<!doctype html><title>b</title>"); });
const ui = createSecurityUi({ api, basePath: "/security", dev: true, logger: noopLogger }, { entry: DEFAULT_ENTRY });
app.use(ui.basePath, ui.router);
await fetch(`${origin}/security`);
const view = new Bun.WebView({ backend: { type: "chrome", url: false, path: process.env.BUN_CHROME_PATH ?? "/usr/bin/google-chrome", argv: ["--use-gl=disabled"] },
  dataStore: { directory: mkdtempSync(join(tmpdir(), "idle-")) }, width: 1280, height: 900 } as never);
await view.navigate(`${origin}/blank`);
const signed = await view.evaluate(`fetch("/api/auth/sign-up/email",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:"a@example.test",password:"a long passphrase!",name:"A"})}).then(r=>r.status)`);
console.log("sign-up", signed, "cookie Max-Age", EXPIRES, "s; updateAge", UPDATE_AGE, "s");
const signedAt = Date.now();
await view.navigate(`${origin}/security/approvals`);
console.log("visibility:", await view.evaluate("document.visibilityState"));
while (Date.now() - signedAt < RUN_S * 1000) {
  await Bun.sleep(15_000);
  const s = db.session![0];
  const recent = log.slice(-4).map((l) => `${l.t}s ${l.status} cookie=${l.cookie} ${l.path.slice(8, 40)}`);
  console.log(`t=${((Date.now() - signedAt) / 1000).toFixed(0)}s sessions=${db.session!.length}` + (s ? ` row expires in ${((+new Date(s.expiresAt) - Date.now()) / 1000).toFixed(0)}s` : "") + ` api calls=${log.length} last: ${recent.at(-1)}`);
}
const by: Record<string, number> = {}; for (const l of log) by[`${l.status} cookie=${l.cookie}`] = (by[`${l.status} cookie=${l.cookie}`] ?? 0) + 1;
console.log(by);
console.log("first refused:", log.find((l) => l.status === 401));
view.close(); process.exit(0);
