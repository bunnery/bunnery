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

// A logo: a path on this origin, or an SVG written into the address.
const logo = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#0f766e"/></svg>',
)}`;

const app = new BunHttpAdapter();
const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/",
  // Your name and logo, and where the logo leads.
  brand: { name: "Acme", logo, homeUrl: "/" },
  // Your colours, for either scheme. Leave a token out to keep its colour.
  theme: {
    mode: "system",
    light: { accent: "#0f766e", focus: "#0f766e" },
    dark: { accent: "#2dd4bf", accentContrast: "#04201c" },
  },
  // Your words, by language and message.
  messages: {
    en: {
      "auth.signIn.title": "Welcome back",
      "auth.fields.emailPlaceholder": "ada@acme.example",
    },
  },
  // Print the pages' warnings plainly, such as a colour pair hard to read.
  logger: (event) => console.log(`${event.level}: ${event.message}`),
});
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

await app.listen(3000);
console.log("Open http://localhost:3000/auth/sign-in");
