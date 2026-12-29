/**
 * `authFields()`' messages naming a translation key: the server answers the
 * key beside the English, with the rule that failed (`keyword`) and its
 * values (`params`), so a client in another language words the message
 * itself. The sign-in pages' side of the same keys is
 * `../../ui/auth/02-fields/message-keys.ts`.
 *
 * ```bash
 * bun 10-fields/message-keys.ts
 * ```
 *
 * - `messages: { maxLength: { key } }` names the key; the English stays the
 *   rule's default message.
 * - `messages: { required: { key, message } }` names the key and the
 *   English shown where a language has no text for it.
 * - Every wrong field carries `keyword` and, for a rule with values,
 *   `params`; only the keyed ones carry `key`.
 * - A key that is not a namespace and a key (`app.fields.companyTooLong`)
 *   is refused at start-up with a `ConfigError`.
 */
import { authFields } from "@bunnery/auth/fields";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { jsonPost, ORIGIN, PASSWORD, sharedOptions } from "../shared/auth";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("authFields(): messages that name a translation key");

const profile = authFields({
  company: {
    type: "text",
    placeholder: "Example Org",
    required: true,
    maxLength: 80,
    messages: {
      maxLength: { key: "app.fields.companyTooLong" },
      required: {
        key: "app.fields.companyNeeded",
        message: "Name your company.",
      },
    },
  },
  seats: { type: "integer", placeholder: "5", min: 1, max: 500 },
});

const auth = betterAuth({
  ...sharedOptions(
    memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  ),
  user: { additionalFields: profile.additionalFields },
  plugins: [profile.plugin()],
});

const post = (body: Record<string, string | number>) =>
  auth.handler(
    new Request(
      `${ORIGIN}/api/auth/sign-up/email`,
      jsonPost({
        email: "ada@example.com",
        password: PASSWORD,
        name: "Ada",
        ...body,
      }),
    ),
  );

/** One wrong field, as the plugin answers it. */
interface WrongField {
  /** The field's name. */
  name: string;
  /** The English message. */
  message: string;
  /** The rule that failed. */
  keyword: string;
  /** The app's translation key, when it named one. */
  key?: string;
  /** The rule's values. */
  params?: Record<string, string | number>;
}

/* ------------------------------------------------------------------ */
step("The description carries the keys; the English stays");

const company = profile.description[0];
show("messageKeys", company?.messageKeys);
checkEqual("each keyed rule's key", company?.messageKeys, {
  maxLength: "app.fields.companyTooLong",
  required: "app.fields.companyNeeded",
});
checkEqual(
  "the default English kept",
  company?.messages.maxLength,
  "Use 80 characters or fewer.",
);
checkEqual(
  "the English given with the key",
  company?.messages.required,
  "Name your company.",
);

/* ------------------------------------------------------------------ */
step("The answer: the key, the rule and its values");

const long = await post({ company: "x".repeat(81), seats: 900 });
checkEqual("400", long.status, 400);
const problem = (await long.json()) as { code: string; fields: WrongField[] };
show("fields", problem.fields);
checkEqual("every wrong field, worded and named", problem.fields, [
  {
    name: "company",
    message: "Use 80 characters or fewer.",
    keyword: "maxLength",
    key: "app.fields.companyTooLong",
    params: { limit: 80 },
  },
  {
    name: "seats",
    message: "Use 500 or less.",
    keyword: "max",
    params: { limit: 500 },
  },
]);

const missing = await post({});
const empty = (await missing.json()) as { fields: WrongField[] };
checkEqual("a required field's key and English", empty.fields, [
  {
    name: "company",
    message: "Name your company.",
    keyword: "required",
    key: "app.fields.companyNeeded",
  },
]);

/* ------------------------------------------------------------------ */
step("A key that is not one");

await checkRejects(
  "a key with no namespace",
  () =>
    authFields({
      company: { type: "text", messages: { required: { key: "needed" } } },
    }),
  { name: "ConfigError", message: /messages\.required\.key/ },
);

summary();
