import type { AuthRequest } from "@bunnery/auth";
import type { BunResponse } from "@bunnery/common";
import { mountAuth, requireSession } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { auth } from "./auth";

const page = Bun.file(`${import.meta.dir}/index.html`);

const app = new BunHttpAdapter();
mountAuth(app, auth);
// The bundle `bun build` made from page.ts.
app.useStaticAssets(`${import.meta.dir}/public`, {
  prefix: "/public",
});
app.get("/", async (_req, res: BunResponse) => {
  res.type("html").send(await page.text());
});
app.get(
  "/me",
  requireSession(auth),
  (req: AuthRequest<typeof auth>, res: BunResponse) => {
    res.json({ email: req.user?.email });
  },
);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
