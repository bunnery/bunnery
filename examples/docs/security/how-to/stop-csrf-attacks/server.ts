import type { BunRequest, RouterHandler } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity, securityProfile } from "@bunnery/security/http";

const security = createSecurity<BunRequest>({ policy: {} });

const app = new BunHttpAdapter();
// The CSRF check is on by default.
await installSecurity(app, security);

// A form your own pages post, signed in by a cookie.
app.post("/transfer", (_req, res) => res.send("Sent\n"));

// The payment page posts the visitor back here.
const back = securityProfile("payment-return", {
  crossSite: true,
});
const paid: RouterHandler = (_req, res) => {
  res.send("Paid\n");
};
app.post("/payments/return", back, paid);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
