import { hcaptcha, turnstile } from "../../../../../packages/security/lib/challenge/captcha";
const ctx = { client: "203.0.113.10", risk: 0, hostname: "app.test" };
// hCaptcha's siteverify answers no `action`; a provider given one refuses every good token.
const hc = hcaptcha({ siteKey: "10000000-ffff-ffff-ffff-000000000001", secret: "0x0000000000000000000000000000000000000000", action: "login",
  fetch: async () => Response.json({ success: true, hostname: "app.test" }) });
console.log("hcaptcha with action:", await hc.verify("tok", ctx));
// Turnstile's dummy secret answers hostname example.com; the default hostname check refuses it.
const ts = turnstile({ siteKey: "1x00000000000000000000AA", secret: "1x0000000000000000000000000000000AA",
  fetch: async () => Response.json({ success: true, hostname: "example.com", "error-codes": [] }) });
console.log("turnstile dummy keys, default hostnames:", await ts.verify("XXXX.DUMMY.TOKEN.XXXX", ctx));
