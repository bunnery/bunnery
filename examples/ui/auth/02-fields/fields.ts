/**
 * Your own sign-up fields, declared once: the sign-up form and the server
 * hold them to the same rules.
 *
 * ```bash
 * bun auth/02-fields/fields.ts
 * ```
 *
 * `authFields()` from `@bunnery/auth/fields` declares the fields for
 * better-auth (`additionalFields`, with a validator each) and for the
 * sign-in pages (`describeAuth()` finds them on the instance). `authUi()`
 * serves them in its `config.json`, where `checkField()` from
 * `@bunnery/ui/auth/browser` is the form's check: the page refuses exactly
 * what the server refuses. `authUi({ fields })` changes only how a field
 * reads, never its rules.
 */
import type { AuthUiConfig } from "@bunnery/ui/auth/browser";
import { mountAuth } from "@bunnery/auth";
import { authFields } from "@bunnery/auth/fields";
import { BunRouter, noopLogger } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { checkField } from "@bunnery/ui/auth/browser";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("Your own sign-up fields");

const ORIGIN = "http://localhost:3000";

/* ------------------------------------------------------------------ */
step("Declare the fields once, for better-auth and the pages");
const profile = authFields({
  company: {
    type: "text",
    label: "Company",
    placeholder: "Example Org",
    maxLength: 40,
  },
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
  baseURL: ORIGIN,
  secret: "examples-only-secret-change-me-0123456789",
  database: memoryAdapter({ user: [], session: [], account: [] }),
  emailAndPassword: { enabled: true },
  user: { additionalFields: profile.additionalFields },
  plugins: [profile.plugin()],
  logger: { disabled: true },
});
const app = new BunRouter();
const ui = authUi({
  auth,
  basePath: "/auth",
  // How a field reads, by name: never its rules.
  fields: {
    seats: { label: "Team size", help: "How many people will sign in" },
  },
  logger: noopLogger,
});
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

/* ------------------------------------------------------------------ */
step("config.json carries them, with the server's rules");
const config = (await (
  await app.fetch(`${ORIGIN}/auth/config.json`)
).json()) as AuthUiConfig;
const fields = config.description.signUp.fields;
show(
  "the sign-up fields",
  fields.map((field) => `${field.name} (${field.type})`),
);
checkEqual(
  "in their order",
  fields.map((field) => field.name),
  ["company", "plan", "seats"],
);
check(
  "each enforced by the server",
  fields.every((field) => field.enforced),
);
checkEqual("the label authUi() gave", config.fields.seats?.label, "Team size");

/** The field named `name`. */
const field = (name: string) => fields.find((each) => each.name === name)!;

/** Signs up with `extra` beside the name, address and password: the status and body. */
async function signUp(email: string, extra: Record<string, unknown>) {
  const response = await app.fetch(`${ORIGIN}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({
      name: "Ada Lovelace",
      email,
      password: "a long enough passphrase",
      ...extra,
    }),
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

/* ------------------------------------------------------------------ */
step("The form and the server refuse the same values");
for (const [name, value] of [
  ["seats", 0],
  ["seats", 1.5],
  ["plan", "enterprise"],
  ["company", "x".repeat(41)],
] as const) {
  const form = checkField(field(name), value);
  const server = await signUp(
    `bad-${name}-${String(value).length}@example.com`,
    {
      [name]: value,
    },
  );
  const named = (server.body.fields as { name: string }[] | undefined)?.map(
    (each) => each.name,
  );
  show(`${name} = ${JSON.stringify(value)}`, { form, server: server.status });
  check(`the form refuses ${name} = ${JSON.stringify(value)}`, form !== null);
  checkEqual(`the server refuses it, naming ${name}`, named, [name]);
}

step("And accept the same values");
const good = { company: "Example Org", plan: "team", seats: 12 };
for (const [name, value] of Object.entries(good)) {
  checkEqual(`the form accepts ${name}`, checkField(field(name), value), null);
}
const accepted = await signUp("ada@example.com", good);
checkEqual("the server signs up", accepted.status, 200);
const user = accepted.body.user as Record<string, unknown>;
checkEqual(
  "the user has them",
  { company: user.company, plan: user.plan, seats: user.seats },
  good,
);

summary();
