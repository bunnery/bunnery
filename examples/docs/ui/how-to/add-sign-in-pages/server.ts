import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

// Your better-auth, as you would write it anyway.
const auth = betterAuth({
  baseURL: "http://localhost:3000",
  // Make your own: openssl rand -base64 32
  secret: Bun.env.BETTER_AUTH_SECRET ?? "change-me-to-a-long-random-secret",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
  // Hand better-auth's errors to the app, and read the address the app resolved.
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});

const app = new BunHttpAdapter();

// The pages, at /auth; better-auth itself answers at /api/auth.
const ui = authUi({ auth, basePath: "/auth", afterSignIn: "/" });
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

// Your app's own page, which reads the session.
app.get("/", async (req, res) => {
  const session = await auth.api.getSession({ headers: req.request.headers });
  if (session === null) {
    res.redirect(ui.links.signIn("/"));
    return;
  }
  res.send(`Hello, ${session.user.name}. Sign out at ${ui.basePath}/sign-out`);
});

await app.listen(3000);
console.log("Open http://localhost:3000/");
