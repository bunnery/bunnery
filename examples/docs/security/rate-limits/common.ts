import type { BunRequest } from "@kingsleyweb/bun-common";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { createSecurity } from "@kingsleyweb/bun-security";
import { installSecurity } from "@kingsleyweb/bun-security/http";

const security = createSecurity<BunRequest>({
  policy: {
    internal: false,
    limits: [
      {
        id: "login",
        limit: 3,
        window: "1m",
        routes: ["POST /login"],
      },
    ],
  },
});

const app = new BunHttpAdapter();
await installSecurity(app, security); // before your routes

app.post("/login", (req, res) => res.send("Welcome!\n"));

await app.listen(3000);
