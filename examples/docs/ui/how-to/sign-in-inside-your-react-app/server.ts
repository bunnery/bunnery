import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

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
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});

const app = new BunHttpAdapter();
// authUi() still serves the configuration your page reads, and its own
// pages for the links your page does not draw (sign up, forgot password).
const ui = authUi({ auth, basePath: "/auth", afterSignIn: "/" });
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

// Your app's own page, and the bundle `bun build` made.
app.useStaticAssets(`${import.meta.dir}/public`, { prefix: "/public" });
app.get("/", async (_req, res) => {
  await res.sendFile(`${import.meta.dir}/index.html`);
});

await app.listen(3000);
console.log("Open http://localhost:3000/");
