/**
 * Other operators by name on @bunnery/security's control plane, from
 * better-auth's users: `authorizeSecurityApi(...)` spread into
 * `createSecurityApi` (which supplies `operatorNames`), and
 * `authOperatorNames(auth)` beside `authOperator(auth)`, both given one
 * `name` option. Each lookup is asserted through `POST /operators/lookup`,
 * what the security UI asks to show who did what.
 *
 * ```bash
 * bun 04-security/operator-names.ts
 * ```
 *
 * - **By default a user is named by their name, else their e-mail
 *   address**, so a user without a name is shown by their address to every
 *   operator who may read names.
 * - **`{ name: (user) => user.name || undefined }`** on both helpers never
 *   shows an address: a user with no name is shown as the id (the lookup
 *   answers `null`). Pass `authOperator` the same option, so the operator's
 *   own name follows the same rule.
 * - An id with no user is `null` too.
 */
import { generateKeyPairSync } from "node:crypto";
import type { AuthOperatorOptions } from "@bunnery/auth/security";
import { mountAuth } from "@bunnery/auth";
import { authorizeSecurityApi, roleRules } from "@bunnery/auth/authorize";
import { authOperator, authOperatorNames } from "@bunnery/auth/security";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import type { SecurityApiOptions } from "@bunnery/security/control";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { admin } from "better-auth/plugins";
import { cookieOf, jsonPost, PASSWORD, sharedOptions } from "../shared/auth";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Operators by name: authorizeSecurityApi and authOperatorNames");

/** better-auth's tables, kept here so the example can set a role and clear a name. */
const db: Record<string, Record<string, unknown>[]> = {
  user: [],
  session: [],
  account: [],
  verification: [],
};
const auth = betterAuth({
  ...sharedOptions(memoryAdapter(db)),
  plugins: [admin()],
});

const app = new BunHttpAdapter(0, { logger: noopLogger });
mountAuth(app, auth);

/** Signs `email` up through better-auth's route: its user id and session cookie. */
async function signUp(email: string, name: string) {
  const response = await app.fetch(
    "/api/auth/sign-up/email",
    jsonPost({ email, password: PASSWORD, name }),
  );
  const body = (await response.json()) as { user: { id: string } };
  return { id: body.user.id, cookie: cookieOf(response) };
}

const olu = await signUp("olu@example.test", "Olu Owner");
const ada = await signUp("ada@example.test", "Ada Lovelace");
const sam = await signUp("sam@example.test", "Sam");
// Olu is an admin; Sam's account has no name (an import, say).
for (const user of db.user) {
  if (user.id === olu.id) user.role = "admin";
  if (user.id === sam.id) user.name = "";
}

/** What every control plane here shares. */
const common = {
  store: memoryStore(),
  signing: {
    keyId: "sk_example",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "fleet-keying-secret-for-the-example-0123456789" },
  logger: noopLogger,
  // Lookups change nothing: no step-up needed to show here.
  allowWithoutStepUp: true,
} satisfies Partial<SecurityApiOptions>;

// The first: authorizeSecurityApi's authenticate, authorize and operatorNames.
const byRole = createSecurityApi({
  ...common,
  ...authorizeSecurityApi(auth, roleRules({ admin: ["*"] })),
  basePath: "/role-api",
});
app.use(byRole.basePath, byRole.router);

// The second: authOperator and authOperatorNames, one name rule for both.
const names: AuthOperatorOptions<typeof auth> = {
  name: (user) => user.name || undefined,
};
const byName = createSecurityApi({
  ...common,
  store: memoryStore(),
  authenticate: authOperator(auth, names),
  operatorNames: authOperatorNames(auth, names),
  owners: [olu.id],
  basePath: "/name-api",
});
app.use(byName.basePath, byName.router);

/** `POST <basePath>/operators/lookup` as `cookie`: each id's name, or null. */
async function lookup(basePath: string, cookie: string, ids: string[]) {
  const response = await app.fetch(`${basePath}/operators/lookup`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      cookie,
    },
    body: JSON.stringify({ ids }),
  });
  const body = (await response.json()) as {
    operators?: { id: string; name: string | null }[];
  };
  return {
    status: response.status,
    names: Object.fromEntries(
      (body.operators ?? []).map((operator) => [operator.id, operator.name]),
    ),
  };
}

const NOBODY = "no-such-user";

/* ------------------------------------------------------------------ */
step("authorizeSecurityApi(...) spread: it supplies operatorNames");

const meta = (await (
  await app.fetch(`${byRole.basePath}/meta`, {
    headers: { cookie: olu.cookie },
  })
).json()) as { operatorNames?: boolean };
checkEqual("GET /meta says the API names operators", meta.operatorNames, true);
const asAdmin = await lookup(byRole.basePath, olu.cookie, [
  olu.id,
  ada.id,
  sam.id,
  NOBODY,
]);
show("names", asAdmin.names);
checkEqual("by name, else e-mail address; no user is null", asAdmin.names, {
  [olu.id]: "Olu Owner",
  [ada.id]: "Ada Lovelace",
  [sam.id]: "sam@example.test",
  [NOBODY]: null,
});

/* ------------------------------------------------------------------ */
step("authOperatorNames(auth, { name }) beside authOperator: never an address");

const asOwner = await lookup(byName.basePath, olu.cookie, [
  olu.id,
  ada.id,
  sam.id,
  NOBODY,
]);
show("names", asOwner.names);
checkEqual("Sam has no name: null, so the UI shows the id", asOwner.names, {
  [olu.id]: "Olu Owner",
  [ada.id]: "Ada Lovelace",
  [sam.id]: null,
  [NOBODY]: null,
});

summary();
