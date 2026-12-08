import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";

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
