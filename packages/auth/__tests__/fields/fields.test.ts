/**
 * `authFields()`: every type and rule refused and accepted by the generated
 * validator, on better-auth's memory adapter and on `bunSqlAdapter` over
 * SQLite; the wrong-typed values better-auth stores as sent
 * (better-auth/better-auth#13604) refused, with the same sign-up through
 * plain `additionalFields` as the negative control; the plugin's per-field
 * answer; `unique` against another user; messages replaced per field; the
 * declaration's refusals; and `describeAuth` finding the declared fields.
 */
import type { BetterAuthOptions } from "better-auth";
import { createTestLogger } from "@bunnery/common";
import { describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { z } from "zod";
import { authFields } from "../../lib/fields";
import { compileField } from "../../lib/fields/rules";
import { bunSqlAdapter } from "../../lib/sql";
import { describeAuth } from "../../lib/ui";
import { AUTH_FIELD_MARKER } from "../../lib/ui/marker";

const ORIGIN = "http://localhost";
let users = 0;

const profile = authFields({
  company: {
    type: "text",
    label: "Company",
    placeholder: "Example Org",
    maxLength: 20,
  },
  plan: {
    type: "select",
    label: "Plan",
    required: true,
    defaultValue: "free",
    options: [
      { value: "free", label: "Free" },
      { value: "team", label: "Team" },
    ],
  },
  seats: {
    type: "integer",
    label: "Seats",
    placeholder: "5",
    min: 1,
    max: 500,
  },
  marketing: { type: "boolean", label: "Send me news" },
  handle: {
    type: "text",
    label: "Handle",
    placeholder: "ada-l",
    minLength: 3,
    pattern: /^[a-z0-9-]+$/,
    patternMessage: "Use lower-case letters, digits and dashes.",
    unique: true,
    messages: { unique: "That handle is taken." },
  },
  website: { type: "url", label: "Website", required: false },
  birthday: { type: "date", label: "Birthday", min: "1900-01-01" },
  interests: {
    type: "multiselect",
    label: "Interests",
    options: [
      { value: "jobs", label: "Jobs" },
      { value: "cache", label: "Cache" },
    ],
  },
  tier: { type: "text", label: "Tier", placeholder: "gold", profile: "show" },
  code: {
    type: "text",
    label: "Invite code",
    placeholder: "ABC-123",
    schema: z.string().startsWith("ABC", { error: "Codes start with ABC." }),
  },
});

/** An instance with the declared fields, on `database`. */
function make(database: BetterAuthOptions["database"], plugin = true) {
  return betterAuth({
    baseURL: ORIGIN,
    secret: "x".repeat(40),
    database,
    logger: { disabled: true },
    rateLimit: { enabled: false },
    onAPIError: { throw: true, errorURL: "/auth/error" },
    emailAndPassword: { enabled: true },
    user: { additionalFields: profile.additionalFields },
    plugins: plugin ? [profile.plugin()] : [],
  });
}

function memory() {
  return memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  });
}

/** Signs up a fresh address with `fields`. */
async function signUp(
  auth: { handler: (request: Request) => Promise<Response> },
  fields: Record<string, unknown>,
) {
  const response = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        email: `person${++users}@example.com`,
        password: "a long passphrase!",
        name: "Person",
        ...fields,
      }),
    }),
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
    cookie: response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; "),
  };
}

const WRONG_TYPES = { plan: "enterprise", seats: "many", marketing: "yes" };

for (const [engine, database] of [
  ["memory", memory],
  ["sqlite", () => bunSqlAdapter({ url: ":memory:", syncSchema: true })],
] as const) {
  describe(`authFields on ${engine}`, () => {
    test("the wrong-typed values of better-auth/better-auth#13604 are refused, each named", async () => {
      const auth = make(database());
      const refused = await signUp(auth, WRONG_TYPES);
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        code: "VALIDATION_ERROR",
        message: "Choose one of the options.",
        fields: [
          { name: "plan", message: "Choose one of the options." },
          { name: "seats", message: "Enter a whole number." },
          { name: "marketing", message: "Choose yes or no." },
        ],
      });
    });

    test("without the plugin, the validators still refuse (the first only, unnamed)", async () => {
      const auth = make(database(), false);
      const refused = await signUp(auth, WRONG_TYPES);
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        code: "VALIDATION_ERROR",
        message: "Choose one of the options.",
      });
      expect(refused.body.fields).toBeUndefined();
    });

    test("negative control: the same sign-up through plain additionalFields stores them as sent", async () => {
      const plain = betterAuth({
        baseURL: ORIGIN,
        secret: "x".repeat(40),
        database: database(),
        logger: { disabled: true },
        rateLimit: { enabled: false },
        emailAndPassword: { enabled: true },
        user: {
          additionalFields: {
            plan: {
              type: ["free", "team"],
              required: true,
              defaultValue: "free",
            },
            seats: { type: "number", required: false },
            marketing: { type: "boolean", required: false },
          },
        },
      });
      const stored = await signUp(plain, WRONG_TYPES);
      expect(stored.status).toBe(200);
      expect(stored.body.user).toMatchObject({ plan: "enterprise" });
    });

    test("valid values are stored normalised: trimmed text, a date, the default", async () => {
      const auth = make(database());
      const made = await signUp(auth, {
        company: "  Example Org  ",
        seats: 5,
        marketing: true,
        handle: `ada-${users}`,
        website: "https://example.com",
        birthday: "1990-05-17",
        interests: ["jobs", "cache"],
        code: "ABC-1",
      });
      expect(made.status).toBe(200);
      const user = made.body.user as Record<string, unknown>;
      expect(user).toMatchObject({
        company: "Example Org",
        plan: "free",
        seats: 5,
        marketing: true,
        website: "https://example.com",
        interests: ["jobs", "cache"],
      });
      expect(new Date(String(user.birthday)).toISOString()).toBe(
        "1990-05-17T00:00:00.000Z",
      );
    });

    test("each rule's message, every wrong field at once", async () => {
      const auth = make(database());
      const refused = await signUp(auth, {
        company: "x".repeat(21),
        seats: 0,
        handle: "AB",
        website: "ftp://example.com",
        birthday: "1899-12-31",
        interests: ["jobs", "jobs"],
        code: "XYZ",
      });
      expect(refused.status).toBe(400);
      expect(refused.body.fields).toEqual([
        {
          name: "company",
          message: "Use 20 characters or fewer.",
          keyword: "maxLength",
          params: { limit: 20 },
        },
        {
          name: "seats",
          message: "Use 1 or more.",
          keyword: "min",
          params: { limit: 1 },
        },
        {
          name: "handle",
          message: "Use at least 3 characters.",
          keyword: "minLength",
          params: { limit: 3 },
        },
        {
          name: "website",
          message: "Enter a web address starting with https:// or http://.",
          keyword: "type",
        },
        {
          name: "birthday",
          message: "Choose 1900-01-01 or later.",
          keyword: "min",
          params: { limit: "1900-01-01" },
        },
        {
          name: "interests",
          message: "Choose from the options.",
          keyword: "type",
        },
        { name: "code", message: "Codes start with ABC.", keyword: "schema" },
      ]);
      const pattern = await signUp(auth, { handle: "Not_Ok" });
      expect(pattern.body.fields).toEqual([
        {
          name: "handle",
          message: "Use lower-case letters, digits and dashes.",
          keyword: "pattern",
        },
      ]);
    });

    test("unique: another user's value is refused, with the field's own message; their own is fine", async () => {
      const auth = make(database());
      const handle = `taken-${users}`;
      const first = await signUp(auth, { handle });
      expect(first.status).toBe(200);
      const second = await signUp(auth, { handle });
      expect(second.status).toBe(400);
      expect(second.body.fields).toEqual([
        { name: "handle", message: "That handle is taken.", keyword: "unique" },
      ]);
      const update = (body: Record<string, unknown>) =>
        auth.handler(
          new Request(`${ORIGIN}/api/auth/update-user`, {
            method: "POST",
            headers: {
              origin: ORIGIN,
              "content-type": "application/json",
              cookie: first.cookie,
            },
            body: JSON.stringify(body),
          }),
        );
      expect((await update({ handle })).status).toBe(200);
      const otherHandle = `other-${users}`;
      const other = await signUp(auth, { handle: otherHandle });
      expect(other.status).toBe(200);
      const clash = await update({ handle: otherHandle });
      expect(clash.status).toBe(400);
      expect(await clash.json()).toMatchObject({
        fields: [{ name: "handle", message: "That handle is taken." }],
      });
    });

    test("update-user: a field shown but not editable is refused, and a wrong one named", async () => {
      const auth = make(database());
      const made = await signUp(auth, {});
      const response = await auth.handler(
        new Request(`${ORIGIN}/api/auth/update-user`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "content-type": "application/json",
            cookie: made.cookie,
          },
          body: JSON.stringify({ tier: "gold", seats: 9999 }),
        }),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        fields: [
          {
            name: "seats",
            message: "Use 500 or less.",
            keyword: "max",
            params: { limit: 500 },
          },
          {
            name: "tier",
            message: "This can't be changed here.",
            keyword: "readOnly",
          },
        ],
      });
    });
  });
}

describe("authFields: what it hands better-auth and the pages", () => {
  test("additionalFields: the storage types, required, input, returned, unique, a validator, the mark", () => {
    const fields = profile.additionalFields;
    expect(fields.plan).toMatchObject({
      type: ["free", "team"],
      required: true,
      input: true,
      returned: true,
      defaultValue: "free",
    });
    expect(fields.seats.type).toBe("number");
    expect(fields.birthday.type).toBe("date");
    expect(fields.interests.type).toBe("string[]");
    expect(fields.handle).toMatchObject({ unique: true });
    expect(typeof fields.company.validator?.input).toBe("object");
    expect((fields.company as Record<symbol, unknown>)[AUTH_FIELD_MARKER]).toBe(
      profile.description[0],
    );
  });

  test("describeAuth finds the declared fields through the instance, as declared", async () => {
    const auth = make(memory());
    const description = await describeAuth(auth, { warn: false });
    expect(description.signUp.fields).toEqual(
      JSON.parse(JSON.stringify(profile.description)),
    );
    const company = description.signUp.fields[0];
    expect(company).toMatchObject({
      name: "company",
      label: "Company",
      placeholder: "Example Org",
      maxLength: 20,
      enforced: true,
    });
    expect(
      description.account.profileFields.find((field) => field.name === "tier"),
    ).toMatchObject({ profile: "show" });
  });

  test("describeAuth warns about no declared field: each has a validator, and a placeholder where it needs one", async () => {
    const { logger, events } = createTestLogger();
    await describeAuth(make(memory()), { logger });
    const warnings = events
      .filter((event) => event.level === "warn")
      .map((event) => String(event.fields?.warning));
    expect(warnings).not.toContain("unvalidated-field");
    expect(warnings).not.toContain("field-without-placeholder");
    const bare = authFields({ nickname: { type: "text" } });
    const quiet = createTestLogger();
    await describeAuth(
      betterAuth({
        baseURL: ORIGIN,
        secret: "x".repeat(40),
        database: memory(),
        logger: { disabled: true },
        emailAndPassword: { enabled: true },
        user: { additionalFields: bare.additionalFields },
      }),
      { logger: quiet.logger },
    );
    expect(
      quiet.events.map((event) => String(event.fields?.warning)),
    ).toContain("field-without-placeholder");
  });

  test("the sign-up's types follow the declarations", () => {
    type User = ReturnType<typeof make>["$Infer"]["Session"]["user"];
    const plan: User["plan"] = "team";
    const seats: User["seats"] = 5;
    // @ts-expect-error -- a plan outside the options is not a plan
    const wrong: User["plan"] = "enterprise";
    expect([plan, seats, wrong]).toHaveLength(3);
  });

  test("a declaration that cannot work is refused, naming the field", () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [
        { email: { type: "text" } },
        "authFields(): email: better-auth or one of its plugins already has a user field of this name",
      ],
      [
        { "bad-name": { type: "text" } },
        "authFields(): bad-name: the name must be a JavaScript identifier (letters, digits and _)",
      ],
      [
        { a: { type: "colour" } },
        "authFields(): a: type must be one of text, textarea, email, url, tel, integer, number, boolean, select, multiselect, date",
      ],
      [
        { a: { type: "text", colour: 1 } },
        "authFields(): a: unknown key colour",
      ],
      [
        { a: { type: "select" } },
        "authFields(): a: a select needs options: [{ value, label }, …]",
      ],
      [
        { a: { type: "text", options: [] } },
        "authFields(): a: options belong to a select or multiselect",
      ],
      [
        { a: { type: "integer", minLength: 2 } },
        "authFields(): a: minLength and maxLength belong to the text types",
      ],
      [
        { a: { type: "text", minLength: 5, maxLength: 2 } },
        "authFields(): a: minLength may not exceed maxLength",
      ],
      [
        { a: { type: "text", pattern: /x/g } },
        "authFields(): a: pattern may carry no flag but u: the form tests it with u",
      ],
      [
        { a: { type: "text", pattern: "(" } },
        "authFields(): a: pattern is not a valid regular expression with the u flag",
      ],
      [
        { a: { type: "integer", min: 1.5 } },
        "authFields(): a: min of an integer must be a whole number",
      ],
      [
        { a: { type: "date", max: "31/01/2026" } },
        "authFields(): a: max of a date must be YYYY-MM-DD",
      ],
      [
        { a: { type: "number", min: 5, max: 1 } },
        "authFields(): a: min may not exceed max",
      ],
      [
        { a: { type: "number", step: 0 } },
        "authFields(): a: step must be a number above 0",
      ],
      [
        { a: { type: "text", required: true, signUp: false } },
        "authFields(): a: a required field needs signUp, or a defaultValue: sign-up could never give it",
      ],
      [
        { a: { type: "integer", max: 3, defaultValue: 4 } },
        "authFields(): a: defaultValue breaks the field's rules: Use 3 or less.",
      ],
      [
        { a: { type: "text", messages: { colour: "x" } } },
        "authFields(): a: messages: unknown key colour (known: required, type, minLength, maxLength, pattern, min, max, step, unique)",
      ],
      [
        { a: { type: "text", messages: { required: { key: "nodots" } } } },
        "authFields(): a: messages.required.key must be a namespace and a key, dot-separated (app.fields.companyTooLong)",
      ],
      [
        {
          a: {
            type: "text",
            messages: { required: { key: "app.fields.x", text: "y" } },
          },
        },
        "authFields(): a: messages.required: unknown key text (known: key, message)",
      ],
      [
        {
          a: {
            type: "text",
            messages: { required: { key: "app.fields.x", message: "" } },
          },
        },
        "authFields(): a: messages.required.message must be a non-empty string",
      ],
      [
        { a: { type: "text", messages: { required: 7 } } },
        "authFields(): a: messages.required must be a non-empty string",
      ],
      [
        { a: { type: "text", schema: {} } },
        "authFields(): a: schema must be a Standard Schema (zod, valibot, arktype, …)",
      ],
    ];
    for (const [declarations, message] of cases) {
      expect(() => authFields(declarations as never)).toThrow(message);
    }
  });
});

describe("authFields: messages that name a translation key", () => {
  const keyed = authFields({
    company: {
      type: "text",
      label: "Company",
      placeholder: "Example Org",
      required: true,
      maxLength: 8,
      messages: {
        maxLength: { key: "app.fields.companyTooLong" },
        required: {
          key: "app.fields.companyNeeded",
          message: "Name your company.",
        },
      },
    },
    seats: {
      type: "integer",
      label: "Seats",
      placeholder: "5",
      min: 2,
      step: 2,
      messages: { step: { key: "app.fields.seatsStep" } },
    },
    team: { type: "text", label: "Team", placeholder: "Core", maxLength: 3 },
  });

  /** An instance with the keyed fields on memory. */
  function keyedAuth() {
    return betterAuth({
      baseURL: ORIGIN,
      secret: "x".repeat(40),
      database: memory(),
      logger: { disabled: true },
      rateLimit: { enabled: false },
      onAPIError: { throw: true, errorURL: "/auth/error" },
      emailAndPassword: { enabled: true },
      user: { additionalFields: keyed.additionalFields },
      plugins: [keyed.plugin()],
    });
  }

  test("the description keeps the English and lists each rule's key", () => {
    const [company, seats, team] = keyed.description;
    expect(company!.messages.maxLength).toBe("Use 8 characters or fewer.");
    expect(company!.messages.required).toBe("Name your company.");
    expect(company!.messageKeys).toEqual({
      maxLength: "app.fields.companyTooLong",
      required: "app.fields.companyNeeded",
    });
    expect(seats!.messageKeys).toEqual({ step: "app.fields.seatsStep" });
    // Negative control: a field that names no key has no messageKeys.
    expect(team!.messageKeys).toBeUndefined();
    expect(Object.isFrozen(company!.messageKeys)).toBe(true);
  });

  test("describeAuth carries the keys through", async () => {
    const description = await describeAuth(keyedAuth(), { warn: false });
    expect(description.signUp.fields[0]?.messageKeys).toEqual({
      maxLength: "app.fields.companyTooLong",
      required: "app.fields.companyNeeded",
    });
  });

  test("the 400 answers the key beside the English, with the rule's values; a field without a key has none", async () => {
    const auth = keyedAuth();
    const refused = await signUp(auth, {
      company: "x".repeat(9),
      seats: 5,
      team: "abcd",
    });
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({
      code: "VALIDATION_ERROR",
      message: "Use 8 characters or fewer.",
      fields: [
        {
          name: "company",
          message: "Use 8 characters or fewer.",
          keyword: "maxLength",
          key: "app.fields.companyTooLong",
          params: { limit: 8 },
        },
        {
          name: "seats",
          message: "Use a multiple of 2.",
          keyword: "step",
          key: "app.fields.seatsStep",
          params: { step: 2, base: 2 },
        },
        {
          name: "team",
          message: "Use 3 characters or fewer.",
          keyword: "maxLength",
          params: { limit: 3 },
        },
      ],
    });
    const empty = await signUp(auth, {});
    expect(empty.body.fields).toEqual([
      {
        name: "company",
        message: "Name your company.",
        keyword: "required",
        key: "app.fields.companyNeeded",
      },
    ]);
  });

  test("without the plugin, better-auth's own answer is the English message", async () => {
    const auth = betterAuth({
      baseURL: ORIGIN,
      secret: "x".repeat(40),
      database: memory(),
      logger: { disabled: true },
      rateLimit: { enabled: false },
      onAPIError: { throw: true, errorURL: "/auth/error" },
      emailAndPassword: { enabled: true },
      user: { additionalFields: keyed.additionalFields },
    });
    const refused = await signUp(auth, { company: "x".repeat(9) });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toBe("Use 8 characters or fewer.");
  });

  test("each rule's refusal is made once, when the field is compiled", () => {
    const check = compileField(keyed.description[0]!);
    const first = check("x".repeat(9));
    const second = check("y".repeat(12));
    expect(first.failure).toEqual({
      message: "Use 8 characters or fewer.",
      keyword: "maxLength",
      key: "app.fields.companyTooLong",
      params: { limit: 8 },
    });
    expect(second.failure).toBe(first.failure);
    expect(check("Example").failure).toBeNull();
  });
});
