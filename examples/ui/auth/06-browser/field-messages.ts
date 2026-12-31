/**
 * The sign-up page in a reader's language, wording your field's message by
 * the key `authFields()` named for it, in headless Chrome: before sending,
 * and from the server's answer. Skips visibly without Chrome.
 *
 * ```bash
 * bun 06-browser/field-messages.ts
 * ```
 *
 * - **Before sending**: a company name past `maxLength` reads
 *   `"40 caractères au plus."`, the app's French with `{limit}` filled in.
 * - **The server's answer**: a name another user has (`unique`) comes back
 *   with its key, which the page words in French as well.
 * - **The control**: a rule whose key has no French reads in the field's
 *   English.
 */
import { mountAuth } from "@bunnery/auth";
import { authFields } from "@bunnery/auth/fields";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { fill, press, until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, summary } from "../../jobs/shared/check";
import { step, title } from "../../jobs/shared/console";

title("Your field's messages in the reader's language");

const chromePath = chromeOrSkip();
const PASSWORD = "a long enough passphrase";

const profile = authFields({
  company: {
    type: "text",
    label: "Company",
    placeholder: "Example Org",
    minLength: 2,
    maxLength: 40,
    unique: true,
    messages: {
      maxLength: { key: "app.fields.companyTooLong" },
      minLength: { key: "app.fields.companyTooShort" },
      unique: {
        key: "app.fields.companyTaken",
        message: "Another account uses this company.",
      },
    },
  },
});

const app = new BunHttpAdapter(0, { logger: noopLogger });
await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${app.server!.port}`;
const auth = betterAuth({
  baseURL: origin,
  secret: "examples-only-secret-change-me-0123456789",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
  rateLimit: { enabled: false },
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
  user: { additionalFields: profile.additionalFields },
  plugins: [profile.plugin()],
  logger: { disabled: true },
});
const ui = authUi({
  auth,
  basePath: "/auth",
  locale: "fr",
  messages: {
    fr: {
      "app.fields.companyTooLong": "{limit} caractères au plus.",
      "app.fields.companyTaken": "Un autre compte utilise cette société.",
      // No French for app.fields.companyTooShort: its English shows.
    },
  },
  dev: true,
  logger: noopLogger,
});
app.use(ui.basePath, ui.router);
mountAuth(app, auth);
await auth.api.signUpEmail({
  body: {
    email: "grace@example.com",
    password: PASSWORD,
    name: "Grace",
    company: "Example Org",
  },
});

const pageConsole: string[] = [];
const view = await openView(chromePath, pageConsole, async () => {
  await app.close();
});
/** Whether the page shows `words` anywhere. */
const shows = (words: string) =>
  until(view, `document.body.textContent.includes(${JSON.stringify(words)})`);

try {
  await view.navigate(`${origin}/auth/sign-up`);
  await until(view, `document.querySelector('input[name="company"]')`);
  await fill(view, 'input[name="name"]', "Ada");
  await fill(view, 'input[type="email"]', "ada@example.com");
  await fill(view, 'input[type="password"]', PASSWORD);

  /* ---------------------------------------------------------------- */
  step("Before sending: the key's French, with the rule's value");
  await fill(view, 'input[name="company"]', "x".repeat(41));
  await press(view, "form", "Create account");
  check(
    "40 caractères au plus.",
    await shows("40 caractères au plus."),
    await view.evaluate("document.body.textContent.slice(0, 600)"),
  );

  step("The control: no French for the key, so the English");
  await fill(view, 'input[name="company"]', "x");
  await press(view, "form", "Create account");
  check(
    "Use at least 2 characters.",
    await shows("Use at least 2 characters."),
    await view.evaluate("document.body.textContent.slice(0, 600)"),
  );

  /* ---------------------------------------------------------------- */
  step("The server's answer: worded by its key");
  await fill(view, 'input[name="company"]', "Example Org");
  await press(view, "form", "Create account");
  check(
    "Un autre compte utilise cette société.",
    await shows("Un autre compte utilise cette société."),
    await view.evaluate("document.body.textContent.slice(0, 600)"),
  );
} finally {
  view.close();
  await app.close();
}

summary();
