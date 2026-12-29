import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { z } from "zod";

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
  emailAndPassword: {
    enabled: true,
    // Your support desk can still send a reset link.
    sendResetPassword: ({ url }) => {
      console.log(`Reset link: ${url}`);
      return Promise.resolve();
    },
  },
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});

const app = new BunHttpAdapter();

// 1. The pages leave out sign-up and "Forgot password?".
const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/",
  pages: { signUp: false, forgotPassword: false },
});
app.use(ui.basePath, ui.router);

// 2. better-auth's own sign-up route is closed to the public,
//    before better-auth sees the request.
app.post("/api/auth/sign-up/email", (_req, res) => {
  res.status(403).json({ code: "SIGN_UP_CLOSED" });
});
mountAuth(app, auth);

// 3. Your app makes the accounts, for the people you invite.
//    Guard this route with your own admin check.
const Invite = z.object({
  name: z.string().min(1),
  email: z.email(),
  password: z.string().min(8),
});
app.post("/admin/invite", async (req, res) => {
  const body = Invite.parse(await req.webRequest().json());
  const { user } = await auth.api.signUpEmail({ body });
  res.status(201).json({ invited: user.email });
});

await app.listen(3000);
console.log("Open http://localhost:3000/auth/sign-in");
