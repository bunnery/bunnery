/**
 * Your fields' messages in other languages: a rule's message in
 * `authFields()` names a translation key, and `authUi()`'s `messages` holds
 * each language's text for it, with the rule's values as arguments. The
 * pages in a reader's language are `../06-browser/field-messages.ts`.
 *
 * ```bash
 * bun auth/02-fields/message-keys.ts
 * ```
 *
 * - `config.json` carries the English in `messages` and the keys in
 *   `messageKeys`.
 * - The page served in French carries the app's French for the keys.
 * - better-auth's `/sign-up/email` answers each wrong field's `key`,
 *   `keyword` and `params`, which a page words the same way.
 * - `authUi()` refuses, when it is called, a message for a key no field
 *   names and one that uses a value its English does not.
 */
import { mountAuth } from "@bunnery/auth";
import { authFields } from "@bunnery/auth/fields";
import { BunRouter, noopLogger } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { checkEqual, checkRejects, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("Your fields' messages in other languages");

const ORIGIN = "http://localhost:3000";

/* ------------------------------------------------------------------ */
step("Name a key for a rule's message, and give each language's text");
const profile = authFields({
  company: {
    type: "text",
    label: "Company",
    placeholder: "Example Org",
    maxLength: 40,
    messages: { maxLength: { key: "app.fields.companyTooLong" } },
  },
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
const FRENCH = { "app.fields.companyTooLong": "{limit} caractères au plus." };
const app = new BunRouter();
const ui = authUi({
  auth,
  basePath: "/auth",
  messages: { fr: FRENCH },
  logger: noopLogger,
});
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

/** An object, or `undefined` for anything else. */
function readObject(value: unknown): object | undefined {
  return typeof value === "object" && value !== null ? value : undefined;
}

/** An object's string members, by name; `undefined` when it is not one. */
function readStrings(value: unknown): Record<string, string> | undefined {
  const object = readObject(value);
  if (object === undefined) return undefined;
  const out: Record<string, string> = {};
  for (const name of Object.keys(object)) {
    const each = readJson(Reflect.get(object, name));
    if (typeof each === "string") out[name] = each;
  }
  return out;
}

/** A JSON value. */
type Json =
  string | number | boolean | null | Json[] | { [name: string]: Json };

/** A parsed JSON value, as JSON: anything else reads as `null`. */
function readJson(value: unknown): Json {
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.map(readJson);
  const object = readObject(value);
  if (object === undefined) return null;
  const out: { [name: string]: Json } = {};
  for (const name of Object.keys(object)) {
    out[name] = readJson(Reflect.get(object, name));
  }
  return out;
}

/** The first sign-up field of the page's configuration: its keys and English. */
function readFirstField(config: unknown): {
  messageKeys: Record<string, string> | undefined;
  messages: Record<string, string> | undefined;
} {
  const description = Reflect.get(readObject(config) ?? {}, "description");
  const signUp = Reflect.get(readObject(description) ?? {}, "signUp");
  const fields = Reflect.get(readObject(signUp) ?? {}, "fields");
  const first = readObject(Array.isArray(fields) ? fields[0] : undefined) ?? {};
  return {
    messageKeys: readStrings(Reflect.get(first, "messageKeys")),
    messages: readStrings(Reflect.get(first, "messages")),
  };
}

/* ------------------------------------------------------------------ */
step("config.json: the English, and the key by rule");
const company = readFirstField(
  await (await app.fetch(`${ORIGIN}/auth/config.json`)).json(),
);
show("messageKeys", company.messageKeys);
checkEqual("the key", company.messageKeys, {
  maxLength: "app.fields.companyTooLong",
});
checkEqual(
  "the English stays",
  company.messages?.maxLength,
  "Use 40 characters or fewer.",
);

/* ------------------------------------------------------------------ */
step("The page in French carries the app's French for the key");
const html = await (
  await app.fetch(`${ORIGIN}/auth/sign-up`, {
    headers: { "accept-language": "fr" },
  })
).text();
checkEqual(
  "the French message, in the page's configuration",
  html.includes("{limit} caractères au plus."),
  true,
);

/* ------------------------------------------------------------------ */
step("The server's answer: the key and the rule's values");
const refused = await app.fetch(`${ORIGIN}/api/auth/sign-up/email`, {
  method: "POST",
  headers: { origin: ORIGIN, "content-type": "application/json" },
  body: JSON.stringify({
    name: "Ada Lovelace",
    email: "ada@example.com",
    password: "a long enough passphrase",
    company: "x".repeat(41),
  }),
});
const body = readJson(await refused.json());
const fields =
  typeof body === "object" && body !== null && !Array.isArray(body)
    ? body.fields
    : undefined;
show("fields", fields);
checkEqual(
  "400, naming the key and the limit",
  [refused.status, fields],
  [
    400,
    [
      {
        name: "company",
        message: "Use 40 characters or fewer.",
        keyword: "maxLength",
        key: "app.fields.companyTooLong",
        params: { limit: 40 },
      },
    ],
  ],
);

/* ------------------------------------------------------------------ */
step("Refused when authUi() is called");
await checkRejects(
  "a message for a key no field names",
  () =>
    authUi({
      auth,
      messages: { fr: { "app.fields.companyTooShort": "Trop court." } },
      logger: noopLogger,
    }),
  { name: "ConfigError", message: /there is no message with this key/ },
);
await checkRejects(
  "a value the English does not name",
  () =>
    authUi({
      auth,
      messages: { fr: { "app.fields.companyTooLong": "{max} au plus." } },
      logger: noopLogger,
    }),
  { name: "ConfigError", message: /\{max\} is not an argument/ },
);

summary();
