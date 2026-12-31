import type { AuthRequest } from "@bunnery/auth";
import type { BunResponse } from "@bunnery/common";
import { mountAuth, requireSession } from "@bunnery/auth";
import { BunHttpAdapter, cors } from "@bunnery/common";
import { auth, PAGES } from "./auth";

const app = new BunHttpAdapter();
// CORS first: better-auth answers no preflight itself.
app.use(cors({ origin: [PAGES], credentials: true }));
mountAuth(app, auth);

app.get(
  "/me",
  requireSession(auth),
  (req: AuthRequest<typeof auth>, res: BunResponse) => {
    res.json({ email: req.user?.email });
  },
);

await app.listen(3000);
console.log("API on http://localhost:3000/");
