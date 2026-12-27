import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi, authUiLinks } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

const env = Bun.env;
// The pages' addresses, for better-auth's own options.
const links = authUiLinks({ basePath: "/auth" });

const auth = betterAuth({
  baseURL: "http://localhost:3000",
  // Make your own: openssl rand -base64 32
  secret: env.BETTER_AUTH_SECRET ?? "change-me-to-a-long-random-secret",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
  // Each provider is one more button on the sign-in page.
  socialProviders: {
    google: {
      clientId: env.GOOGLE_CLIENT_ID ?? "replace-me",
      clientSecret: env.GOOGLE_CLIENT_SECRET ?? "replace-me",
    },
    github: {
      clientId: env.GITHUB_CLIENT_ID ?? "replace-me",
      clientSecret: env.GITHUB_CLIENT_SECRET ?? "replace-me",
    },
  },
  // A refused or cancelled provider lands on this page.
  onAPIError: { throw: true, errorURL: links.error },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});

const app = new BunHttpAdapter();
const ui = authUi({ auth, basePath: "/auth", afterSignIn: "/" });
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

app.get("/", async (req, res) => {
  const session = await auth.api.getSession({
    headers: req.request.headers,
  });
  if (session === null) {
    res.redirect(ui.links.signIn("/"));
    return;
  }
  res.send(`Hello, ${session.user.name}`);
});

await app.listen(3000);
console.log("Open http://localhost:3000/");
