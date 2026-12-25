import type { AuthUiOptions } from "@bunnery/ui/auth";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

const auth = betterAuth({
  baseURL: "http://localhost:3000",
  secret: "change-me-to-a-long-random-secret",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
});

// Words from a file TypeScript cannot check, such as a translator's JSON:
// in your code, TypeScript marks a misspelt key before you run it.
const fromFile: Record<string, string> = JSON.parse(
  '{ "auth.signIn.titel": "Welcome back" }',
);

// Three mistakes authUi() refuses, before anything is served.
const mistakes: Partial<AuthUiOptions>[] = [
  { theme: { light: { accent: "teal" } } },
  { brand: { name: "Acme", logo: "https://cdn.example.com/logo.svg" } },
  { messages: { en: fromFile } },
];
for (const mistake of mistakes) {
  try {
    authUi({ auth, basePath: "/auth", ...mistake });
  } catch (error) {
    console.log((error as Error).message);
  }
}

// A colour pair that is hard to read is allowed, with a warning.
authUi({
  auth,
  basePath: "/auth",
  theme: { light: { accent: "#0f766e", accentContrast: "#5eead4" } },
  logger: (event) => console.log(`${event.level}: ${event.message}`),
});
