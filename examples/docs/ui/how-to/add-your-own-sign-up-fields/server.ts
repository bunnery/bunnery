import { mountAuth } from "@bunnery/auth";
import { authFields } from "@bunnery/auth/fields";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

// Your fields, declared once: for better-auth, and for the sign-up form.
const profile = authFields({
  company: { type: "text", placeholder: "Example Org", maxLength: 80 },
  plan: {
    type: "select",
    required: true,
    defaultValue: "free",
    options: [
      { value: "free", label: "Free" },
      { value: "team", label: "Team" },
    ],
  },
  seats: { type: "integer", placeholder: "5", min: 1, max: 500 },
});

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
  user: { additionalFields: profile.additionalFields },
  plugins: [profile.plugin()],
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});

const app = new BunHttpAdapter();
const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/",
  // How a field reads on the form. Its rules stay the server's.
  fields: {
    seats: { label: "Team size", help: "How many people will sign in" },
  },
});
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

await app.listen(3000);
console.log("Open http://localhost:3000/auth/sign-up");
