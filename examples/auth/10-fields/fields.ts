/**
 * `authFields()` of `@bunnery/auth/fields`, on the server: fields of every
 * type, their rules, the plugin's one answer naming every wrong field,
 * `unique`, a profile field that is only shown, and the declarations that
 * cannot work. The sign-in pages' side of the same fields is
 * `../../ui/auth/02-fields/`.
 *
 * ```bash
 * bun 10-fields/fields.ts
 * ```
 *
 * - `additionalFields` goes to better-auth; each entry carries a validator,
 *   so a wrong value is refused on every adapter.
 * - `plugin()` checks every declared field of `/sign-up/email` and
 *   `/update-user` at once and answers `400`
 *   `{ code: "VALIDATION_ERROR", fields: [{ name, message }] }`.
 * - The session's user is typed from the declarations: `plan` is
 *   `"free" | "team"`.
 * - A declaration that cannot work throws `ConfigError` at start-up,
 *   naming the field.
 */
import { authFields } from "@bunnery/auth/fields";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { z } from "zod";
import {
  cookieOf,
  jsonPost,
  ORIGIN,
  PASSWORD,
  sharedOptions,
} from "../shared/auth";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("authFields(): custom sign-up fields on the server");

const profile = authFields({
  company: {
    type: "text",
    placeholder: "Example Org",
    minLength: 2,
    maxLength: 80,
  },
  bio: {
    type: "textarea",
    placeholder: "A line about you",
    maxLength: 200,
    signUp: false,
  },
  website: { type: "url", placeholder: "https://example.org" },
  phone: { type: "tel", placeholder: "+44 20 7946 0000" },
  backupEmail: { type: "email", placeholder: "ada@example.org" },
  plan: {
    type: "select",
    required: true,
    defaultValue: "free",
    options: [
      { value: "free", label: "Free" },
      { value: "team", label: "Team" },
    ],
  },
  topics: {
    type: "multiselect",
    options: [
      { value: "jobs", label: "Jobs" },
      { value: "cache", label: "Cache" },
    ],
  },
  seats: {
    type: "integer",
    placeholder: "5",
    min: 1,
    max: 500,
    messages: { max: "Ask us for more than 500 seats." },
  },
  budget: { type: "number", placeholder: "99.5", min: 0, step: 0.5 },
  terms: { type: "boolean", required: true, label: "I accept the terms" },
  birthday: { type: "date", min: "1900-01-01", max: "2030-12-31" },
  handle: {
    type: "text",
    placeholder: "ada-l",
    pattern: /^[a-z0-9-]+$/,
    patternMessage: "Use lower-case letters, digits and dashes.",
    unique: true,
  },
  referral: {
    type: "text",
    placeholder: "FRIEND-2026",
    schema: z.string().startsWith("FRIEND-"),
  },
  memberSince: {
    type: "text",
    placeholder: "2026",
    signUp: false,
    profile: "show",
  },
});

const auth = betterAuth({
  ...sharedOptions(
    memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  ),
  user: { additionalFields: profile.additionalFields },
  plugins: [profile.plugin()],
});

const post = (path: string, body: unknown, headers?: Record<string, string>) =>
  auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, jsonPost(body, headers)),
  );
const base = {
  email: "ada@example.com",
  password: PASSWORD,
  name: "Ada",
  terms: true,
};

/* ------------------------------------------------------------------ */
step("One answer naming every wrong field");

const wrong = await post("/sign-up/email", {
  ...base,
  company: "A",
  plan: "enterprise",
  seats: 900,
  budget: 10.25,
  handle: "Ada L",
  referral: "COUPON",
  website: "not a url",
  birthday: "1850-01-01",
  terms: false,
});
checkEqual("400", wrong.status, 400);
const problem = (await wrong.json()) as {
  code: string;
  fields: { name: string; message: string }[];
};
show("fields", problem.fields);
checkEqual("VALIDATION_ERROR", problem.code, "VALIDATION_ERROR");
checkEqual(
  "every wrong field named",
  problem.fields.map((field) => field.name).sort(),
  [
    "birthday",
    "budget",
    "company",
    "handle",
    "plan",
    "referral",
    "seats",
    "terms",
    "website",
  ],
);
const message = (name: string) =>
  problem.fields.find((field) => field.name === name)?.message;
checkEqual(
  "a replaced message",
  message("seats"),
  "Ask us for more than 500 seats.",
);
checkEqual(
  "patternMessage",
  message("handle"),
  "Use lower-case letters, digits and dashes.",
);

/* ------------------------------------------------------------------ */
step("Accepted: trimmed, stored by type, typed on the session");

const created = await post("/sign-up/email", {
  ...base,
  company: "  Example Org  ",
  seats: 5,
  budget: 99.5,
  topics: ["jobs", "cache"],
  birthday: "1990-05-17",
  handle: "ada-l",
  referral: "FRIEND-2026",
});
checkEqual("200", created.status, 200);
const cookie = cookieOf(created);
const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
const user = session!.user;
// The session's user is typed from the declarations.
const plan: "free" | "team" = user.plan;
// @ts-expect-error: and nothing else (`bun --check` fails if this line compiles).
const notAPlan: "enterprise" = user.plan;
void notAPlan;
checkEqual("plan's default", plan, "free");
checkEqual("text trimmed", user.company, "Example Org");
checkEqual("multiselect, a string array", user.topics, ["jobs", "cache"]);
check("a date, stored as a Date", user.birthday instanceof Date, user.birthday);

/* ------------------------------------------------------------------ */
step("unique, and a field the profile only shows");

const taken = await post("/sign-up/email", {
  ...base,
  email: "bob@example.com",
  name: "Bob",
  handle: "ada-l",
});
checkEqual(
  "another user's handle: 400 naming handle",
  [
    taken.status,
    ((await taken.json()) as typeof problem).fields?.map((field) => field.name),
  ],
  [400, ["handle"]],
);
const shown = await post("/update-user", { memberSince: "1999" }, { cookie });
checkEqual('a profile save of a "show" field is refused', shown.status, 400);
const edited = await post(
  "/update-user",
  { bio: "Writes queues." },
  { cookie },
);
checkEqual(
  'an "edit" field saves, though sign-up never showed it',
  edited.status,
  200,
);
checkEqual(
  "the description says where each shows",
  ["bio", "memberSince"].map((name) => {
    const field = profile.description.find((each) => each.name === name);
    return [field?.signUp, field?.profile];
  }),
  [
    [false, "edit"],
    [false, "show"],
  ],
);

/* ------------------------------------------------------------------ */
step("Declarations that cannot work");

const CONFIG = { name: "ConfigError" } as const;
await checkRejects(
  "a name better-auth uses",
  () => authFields({ email: { type: "email" } }),
  { ...CONFIG, message: /email/ },
);
await checkRejects(
  "a rule on the wrong type",
  () => authFields({ seats: { type: "integer", maxLength: 3 } as never }),
  { ...CONFIG, message: /seats/ },
);
await checkRejects(
  "min above max",
  () => authFields({ seats: { type: "integer", min: 10, max: 1 } }),
  { ...CONFIG, message: /seats/ },
);
await checkRejects(
  "a default that breaks the rules",
  () => authFields({ seats: { type: "integer", max: 5, defaultValue: 9 } }),
  { ...CONFIG, message: /seats/ },
);
await checkRejects(
  "an unknown type",
  () => authFields({ colour: { type: "color" } as never }),
  { ...CONFIG, message: /colour/ },
);

summary();
