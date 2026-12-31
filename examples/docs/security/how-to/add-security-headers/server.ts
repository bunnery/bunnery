import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";

const security = createSecurity<BunRequest>({ policy: {} });

// Only this site's own files, and no framing.
const csp = "default-src 'self'; frame-ancestors 'none'";

const app = new BunHttpAdapter();
await installSecurity(app, security, {
  headers: {
    contentSecurityPolicy: csp,
    // Your images come from another site.
    crossOriginResourcePolicy: "cross-origin",
  },
});

app.get("/", (_req, res) => {
  res.setHeader("X-Powered-By", "my-framework");
  res.send("Hello!\n");
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
