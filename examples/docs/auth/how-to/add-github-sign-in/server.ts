import type { AuthRequest } from "@bunnery/auth";
import type { BunResponse } from "@bunnery/common";
import { mountAuth, requireSession } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { auth } from "./auth";

// A page with the button. It asks better-auth where to go.
const home = `<!doctype html>
<title>My app</title>
<button id="github">Sign in with GitHub</button>
<script type="module">
  github.onclick = async () => {
    const answer = await fetch("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "github",
        callbackURL: "/me",
      }),
    });
    location.href = (await answer.json()).url;
  };
</script>`;

const app = new BunHttpAdapter();
mountAuth(app, auth);
app.get("/", (_req, res: BunResponse) => {
  res.type("html").send(home);
});
app.get(
  "/me",
  requireSession(auth),
  (req: AuthRequest<typeof auth>, res: BunResponse) => {
    res.json({ name: req.user?.name, email: req.user?.email });
  },
);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
