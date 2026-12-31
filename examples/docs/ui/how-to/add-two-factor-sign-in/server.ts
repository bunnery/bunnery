import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { twoFactor } from "better-auth/plugins";

const auth = betterAuth({
  appName: "Acme",
  baseURL: "http://localhost:3000",
  // Make your own: openssl rand -base64 32
  secret: Bun.env.BETTER_AUTH_SECRET ?? "change-me-to-a-long-random-secret",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
    twoFactor: [],
  }),
  emailAndPassword: { enabled: true },
  // The second step: a code from an authenticator app,
  // or a backup code.
  plugins: [twoFactor({ issuer: "Acme" })],
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});

const app = new BunHttpAdapter();
const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/",
  // Offer "Trust this device" on the code prompt.
  twoFactor: { trustDevice: true },
});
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
  const { name, twoFactorEnabled } = session.user;
  const second = twoFactorEnabled ? "on" : "off";
  res.send(`Hello, ${name}. Two-factor sign-in: ${second}`);
});

await app.listen(3000);
console.log("Open http://localhost:3000/");
