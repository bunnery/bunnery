/**
 * A keyed field message's English and values (`lib/auth/browser/fieldKeys`),
 * and the pages' wording of it (`app/auth/fields`): the English as an ICU
 * message formats back to the description's English, a translation is used
 * with the rule's values, the server's keyword and values agree with the
 * pages' for every rule, and a field with no key reads as before.
 */
import type { AuthUiConfig } from "../../../lib/auth/browser";
import { authFields } from "@bunnery/auth/fields";
import { compileField } from "@bunnery/auth/lib/fields/rules";
import { createTranslator } from "@bunnery/i18n/lib/core/formatter";
import { describe, expect, it } from "bun:test";
import {
  checkFields,
  ruleMessage,
  serverMessage,
} from "../../../app/auth/fields";
import { checkRules } from "../../../lib/auth/browser/checkField";
import {
  fieldKeyEnglish,
  fieldRuleParams,
  messageTemplate,
  quote,
} from "../../../lib/auth/browser/fieldKeys";

type Field = AuthUiConfig["description"]["signUp"]["fields"][number];

const declared = authFields({
  company: {
    type: "text",
    placeholder: "Example Org",
    required: true,
    minLength: 2,
    maxLength: 80,
    messages: {
      maxLength: { key: "app.fields.companyTooLong" },
      minLength: {
        key: "app.fields.companyTooShort",
        message: "Use {at least} 2 letters, it's 'short'.",
      },
      required: { key: "app.fields.companyNeeded" },
    },
  },
  seats: {
    type: "integer",
    placeholder: "5",
    min: 2,
    max: 1000,
    step: 2,
    messages: {
      step: { key: "app.fields.seatsStep" },
      max: { key: "app.fields.seatsMax", message: "Up to 1000, not 10000." },
    },
  },
  born: {
    type: "date",
    min: "1900-01-01",
    messages: { min: { key: "app.fields.bornMin" } },
  },
  plain: { type: "text", placeholder: "x", maxLength: 3 },
});

/** The fields as a page receives them. */
const FIELDS = new Map(
  (JSON.parse(JSON.stringify(declared.description)) as Field[]).map((field) => [
    field.name,
    field,
  ]),
);
const company = FIELDS.get("company")!;
const seats = FIELDS.get("seats")!;
const born = FIELDS.get("born")!;
const plain = FIELDS.get("plain")!;

/** A translator for `locale` holding `messages`. */
function translator(
  messages: Readonly<Record<string, string>> = {},
  locale = "fr",
) {
  return createTranslator({ locale, layers: [messages] });
}

describe("fieldKeyEnglish", () => {
  it("writes each value the English names as its argument", () => {
    expect(fieldKeyEnglish(company, "maxLength")).toEqual({
      english: "Use {limit} characters or fewer.",
      args: ["limit"],
    });
    expect(fieldKeyEnglish(seats, "step")).toEqual({
      english: "Use a multiple of {step}.",
      args: ["step"],
    });
    expect(fieldKeyEnglish(born, "min")).toEqual({
      english: "Choose {limit} or later.",
      args: ["limit"],
    });
  });

  it("quotes ICU syntax, and leaves a value named twice or inside a number as text", () => {
    // "2" is named once, the braces and the apostrophes quoted.
    expect(fieldKeyEnglish(company, "minLength").english).toBe(
      "Use '{'at least'}' {limit} letters, it''s ''short''.",
    );
    // "1000" also sits inside "10000": it is not a whole token there, so once.
    expect(fieldKeyEnglish(seats, "max")).toEqual({
      english: "Up to {limit}, not 10000.",
      args: ["limit"],
    });
    const twice: Field = {
      ...plain,
      messages: { ...plain.messages, maxLength: "3, not 3 or more." },
    };
    expect(fieldKeyEnglish(twice, "maxLength")).toEqual({
      english: "3, not 3 or more.",
      args: [],
    });
  });

  it("formats back to the description's English, for every rule of every field", () => {
    const english = translator({}, "en");
    for (const field of FIELDS.values()) {
      for (const rule of Object.keys(
        field.messages,
      ) as (keyof Field["messages"])[]) {
        const { english: template } = fieldKeyEnglish(field, rule);
        expect(
          english.text("x.y", template, fieldRuleParams(field, rule) ?? {}),
          `${field.name}.${rule}`,
        ).toBe(field.messages[rule]);
      }
    }
  });

  it("messageTemplate() makes the same English from the server's message and values", () => {
    expect(
      messageTemplate("Use 80 characters or fewer.", { limit: 80 }),
    ).toEqual(fieldKeyEnglish(company, "maxLength"));
  });

  it("quote() is read back as the same text", () => {
    const text = "it's {odd} <b> #1";
    expect(translator({}, "en").text("x.y", quote(text))).toBe(text);
  });
});

describe("the pages' wording", () => {
  const french = translator({
    "app.fields.companyTooLong": "{limit} caractères au plus.",
    "app.fields.companyNeeded": "Nommez votre société.",
    "app.fields.seatsStep": "Un multiple de {step}.",
    // Names a value its English does not: unusable, so the English shows.
    "app.fields.seatsMax": "Jusqu'à {limit}, à partir de {base}.",
  });

  it("words a keyed rule in the language shown, with the rule's values", () => {
    expect(ruleMessage(company, "maxLength", french)).toBe(
      "80 caractères au plus.",
    );
    expect(ruleMessage(seats, "step", french)).toBe("Un multiple de 2.");
    expect(
      checkFields([company, plain], { company: "", plain: "abcd" }, french),
    ).toEqual({
      company: "Nommez votre société.",
      plain: "Use 3 characters or fewer.",
    });
  });

  it("falls back to the English where the language has no text, or no key was named", () => {
    expect(ruleMessage(company, "minLength", french)).toBe(
      "Use {at least} 2 letters, it's 'short'.",
    );
    expect(ruleMessage(seats, "max", french)).toBe("Up to 1000, not 10000.");
    expect(ruleMessage(plain, "maxLength", french)).toBe(
      "Use 3 characters or fewer.",
    );
    // Negative control: without a translator, the English, whatever the key.
    expect(ruleMessage(company, "maxLength", null)).toBe(
      "Use 80 characters or fewer.",
    );
    expect(checkFields([company], { company: "x".repeat(81) })).toEqual({
      company: "Use 80 characters or fewer.",
    });
  });

  it("words the server's answer by its key and values, else its English", () => {
    const answered = {
      name: "company",
      message: "Use 80 characters or fewer.",
      key: "app.fields.companyTooLong",
      params: { limit: 80 },
    };
    expect(serverMessage(answered, french)).toBe("80 caractères au plus.");
    expect(
      serverMessage({ ...answered, key: "app.fields.unknown" }, french),
    ).toBe("Use 80 characters or fewer.");
    expect(serverMessage({ ...answered, key: null }, french)).toBe(
      "Use 80 characters or fewer.",
    );
  });
});

describe("the server's keyword and values against the pages'", () => {
  const VALUES = [
    undefined,
    "",
    "a",
    "ab",
    "x".repeat(81),
    "Example",
    1,
    2,
    3,
    4,
    999,
    1000,
    1002,
    "1899-12-31",
    "1900-01-01",
    true,
  ];

  it("agree for every field and value", () => {
    const found: string[] = [];
    for (const field of FIELDS.values()) {
      const check = compileField(field);
      for (const value of VALUES) {
        const failure = check(value === "" ? undefined : value).failure;
        const rule = checkRules(field, value === "" ? undefined : value);
        const server =
          failure === null
            ? null
            : [failure.keyword, failure.params, failure.key];
        const page =
          rule === null
            ? null
            : [rule, fieldRuleParams(field, rule), field.messageKeys?.[rule]];
        if (JSON.stringify(server) !== JSON.stringify(page)) {
          found.push(
            `${field.name} ${JSON.stringify(value)}: server ${JSON.stringify(server)}, page ${JSON.stringify(page)}`,
          );
        }
      }
    }
    expect(found).toEqual([]);
  });

  it("negative control: a field with its step dropped differs", () => {
    const check = compileField(seats);
    const changed = { ...seats, step: null };
    expect(check(3).failure?.keyword).toBe("step");
    expect(checkRules(changed, 3)).toBeNull();
  });
});
