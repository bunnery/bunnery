// Probe 4: the wrong-typed additional fields of probe 3, on @bunnery/auth's
// SQL adapter over SQLite (`:memory:`), as the UI's e2e tests would run it.
// Run: bun docs/plans/bun-ui/evidence/auth-ui/fields-sqlite.ts
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";

const database = bunSqlAdapter({ url: ":memory:", syncSchema: true });
const auth = betterAuth({
  baseURL: "http://localhost:3000",
  secret: "probe-secret-not-a-real-secret-0123456789",
  database,
  rateLimit: { enabled: false },
  emailAndPassword: { enabled: true },
  user: {
    additionalFields: {
      plan: { type: ["free", "team"], required: true, defaultValue: "free", input: true },
      seats: { type: "number", required: false, input: true },
      marketing: { type: "boolean", required: false, defaultValue: false, input: true },
    },
  },
});
const res = await auth.handler(
  new Request("http://localhost:3000/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: "http://localhost:3000", "content-type": "application/json" },
    body: JSON.stringify({ email: "typed@example.com", password: "correct-horse-battery", name: "T", plan: "enterprise", seats: "many", marketing: "yes" }),
  }),
);
const body = (await res.json()) as { user?: Record<string, unknown>; message?: string };
console.log("sign-up on SQLite:", res.status, body.message ?? "");
if (body.user) {
  const ctx = await auth.$context;
  const stored = (await ctx.internalAdapter.findUserById(String(body.user.id))) as Record<string, unknown>;
  for (const key of ["plan", "seats", "marketing"]) console.log(`stored ${key.padEnd(10)} ${JSON.stringify(stored[key])} (${typeof stored[key]})`);
}
