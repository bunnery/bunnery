/**
 * Validation issues a client words in its own language: each issue's
 * `keyword` and `params`, beside the schema's English `message`.
 *
 * ```bash
 * bun 06-validation/translated-issues.ts
 * ```
 *
 * A 400's `message` is the schema's own text, in English. A client that
 * shows errors in French, Japanese or Arabic needs the rule that failed
 * instead, with its values: `keyword` (a JSON Schema validation keyword,
 * `maxLength`) and `params` (`{ limit: 64 }`). @bunnery/common reads them
 * from zod 4's, valibot 1's and arktype 2's own issues, and keeps the ones a
 * schema of your own sets on its issues. They hold the schema's values
 * only: never what the client sent.
 *
 * This file asserts, through `validate()`'s 400:
 * - zod's rules (`maxLength`, `minimum`, `format`, `required`, `enum`,
 *   `pattern`, `type`), worded from a small French catalogue;
 * - the same rules from valibot and arktype, and none from yup;
 * - a `toStandardSchema()` check naming its own rule, and a param that
 *   repeats the sent value dropped;
 * - `messages: "generic"` and `redactPaths` leaving the rule in place.
 */
import type { ValidationIssue } from "@bunnery/common";
import { BunRouter, toStandardSchema, validate } from "@bunnery/common";
import { type } from "arktype";
import * as v from "valibot";
import * as yup from "yup";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

/** An issue as the 400 answers it: the rule that failed, when known. */
type Issue = Pick<ValidationIssue, "keyword" | "params" | "path" | "target">;

/** A rule's values: flat strings, numbers and booleans. */
type Params = Readonly<Record<string, string | number | boolean>>;

/** Reads one rule's params from a parsed 400, or `undefined`. */
function readParams(value: unknown): Params | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const params: Record<string, string | number | boolean> = {};
  for (const [name, item] of Object.entries(value)) {
    if (
      typeof item === "string" ||
      typeof item === "number" ||
      typeof item === "boolean"
    ) {
      params[name] = item;
    }
  }
  return params;
}

/** Reads the issues of a parsed `{ error, issues }` 400. */
function readIssues(body: unknown): Issue[] {
  if (typeof body !== "object" || body === null || !("issues" in body)) {
    return [];
  }
  const issues = body.issues;
  if (!Array.isArray(issues)) return [];
  return issues.flatMap((item: unknown): Issue[] => {
    if (typeof item !== "object" || item === null) return [];
    const target = "target" in item ? String(item.target) : "";
    const path = "path" in item ? String(item.path) : "";
    const issue: Issue = { target, path };
    if ("keyword" in item && typeof item.keyword === "string") {
      issue.keyword = item.keyword;
    }
    const params = "params" in item ? readParams(item.params) : undefined;
    if (params !== undefined) issue.params = params;
    return [issue];
  });
}

/** A client's catalogue: one sentence per keyword, `{name}` filled from `params`. */
const FRENCH: Readonly<Record<string, string>> = {
  required: "Ce champ est obligatoire.",
  type: "Ce champ doit être de type {type}.",
  maxLength: "Au plus {limit} caractères.",
  minLength: "Au moins {limit} caractères.",
  minimum: "La valeur minimale est {limit}.",
  maximum: "La valeur maximale est {limit}.",
  format: "Le format attendu est {format}.",
  pattern: "La valeur ne respecte pas le motif attendu.",
  enum: "Choisissez une des valeurs proposées.",
};

/** Words an issue from the catalogue, or `undefined` when its keyword has no sentence. */
function inFrench(issue: Issue): string | undefined {
  const sentence =
    issue.keyword === undefined ? undefined : FRENCH[issue.keyword];
  return sentence?.replace(/\{(\w+)\}/g, (whole, name: string) =>
    String(issue.params?.[name] ?? whole),
  );
}

/** Each issue's path and rule, the shape the checks compare. */
function rules(issues: readonly Issue[]): Issue[] {
  return issues.map(({ target, path, keyword, params }) => {
    const rule: Issue = { target, path };
    if (keyword !== undefined) rule.keyword = keyword;
    if (params !== undefined) rule.params = params;
    return rule;
  });
}

const app = new BunRouter();

const SignUp = z.object({
  name: z.string().max(12),
  age: z.number().min(13),
  email: z.email(),
  plan: z.enum(["free", "pro"]),
  postcode: z.string().regex(/^\d{5}$/),
});
app.post(
  "/zod",
  validate({ body: SignUp }, { onFailure: "respond" }),
  (_req, res) => res.status(201).json({ ok: true }),
);
app.post(
  "/valibot",
  validate(
    {
      body: v.object({
        name: v.pipe(v.string(), v.maxLength(12)),
        age: v.pipe(v.number(), v.minValue(13)),
      }),
    },
    { onFailure: "respond" },
  ),
  (_req, res) => res.status(201).json({ ok: true }),
);
app.post(
  "/arktype",
  validate(
    { body: type({ name: "string <= 12", age: "number >= 13" }) },
    { onFailure: "respond" },
  ),
  (_req, res) => res.status(201).json({ ok: true }),
);
app.post(
  "/yup",
  validate(
    { body: yup.object({ name: yup.string().max(12).required() }) },
    { onFailure: "respond" },
  ),
  (_req, res) => res.status(201).json({ ok: true }),
);

/** A check of your own, naming its rule: `{ keyword, params }` on its issue. */
const Coupon = toStandardSchema<{ code: string }>((input) => {
  const code =
    typeof input === "object" && input !== null && "code" in input
      ? String(input.code)
      : "";
  return code.startsWith("SAVE")
    ? { value: { code } }
    : {
        issues: [
          {
            message: "Coupons start with SAVE",
            path: ["code"],
            keyword: "couponPrefix",
            // `prefix` is the schema's; `sent` repeats the client's value and
            // is dropped, so a param can never echo what was sent.
            params: { prefix: "SAVE", sent: code },
          },
        ],
      };
});
app.post(
  "/coupon",
  validate({ body: Coupon }, { onFailure: "respond" }),
  (_req, res) => res.status(201).json({ ok: true }),
);
app.get(
  "/generic",
  validate(
    { query: z.object({ page: z.coerce.number().min(1) }) },
    { onFailure: "respond", messages: "generic", redactPaths: true },
  ),
  (_req, res) => res.json({ ok: true }),
);

/** Posts `body` to `path` and answers the 400's status and issues. */
async function refuse(
  path: string,
  body: unknown,
): Promise<{ status: number; issues: Issue[] }> {
  const response = await app.fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, issues: readIssues(await response.json()) };
}

title("Issues in another language: keyword and params");

/* ------------------------------------------------------------------ */
step("zod 4: each issue names its rule");

const zod = await refuse("/zod", {
  name: "Ada Lovelace-Byron",
  age: 9,
  email: "ada",
  plan: "gold",
  postcode: "ABC",
});
show("400 issues", zod.issues);
checkEqual("a 400", zod.status, 400);
checkEqual("each rule and its schema-side values", rules(zod.issues), [
  { target: "body", path: "name", keyword: "maxLength", params: { limit: 12 } },
  { target: "body", path: "age", keyword: "minimum", params: { limit: 13 } },
  {
    target: "body",
    path: "email",
    keyword: "format",
    params: { format: "email" },
  },
  { target: "body", path: "plan", keyword: "enum" },
  {
    target: "body",
    path: "postcode",
    keyword: "pattern",
    params: { pattern: "^\\d{5}$" },
  },
]);
checkEqual(
  "the client words them in French from its own catalogue",
  zod.issues.map(inFrench),
  [
    "Au plus 12 caractères.",
    "La valeur minimale est 13.",
    "Le format attendu est email.",
    "Choisissez une des valeurs proposées.",
    "La valeur ne respecte pas le motif attendu.",
  ],
);

const missing = await refuse("/zod", { age: "nine" });
checkEqual(
  "a missing field is `required`, a wrong type `type`",
  rules(missing.issues).slice(0, 2),
  [
    { target: "body", path: "name", keyword: "required" },
    {
      target: "body",
      path: "age",
      keyword: "type",
      params: { type: "number" },
    },
  ],
);
check(
  "no param holds what was sent",
  !JSON.stringify(zod.issues.map((issue) => issue.params)).includes("Lovelace"),
);

/* ------------------------------------------------------------------ */
step("valibot 1 and arktype 2: the same keywords; yup: none");

const tooLong = { name: "Ada Lovelace-Byron", age: 9 };
const fromValibot = await refuse("/valibot", tooLong);
const fromArktype = await refuse("/arktype", tooLong);
const expected = [
  { target: "body", path: "name", keyword: "maxLength", params: { limit: 12 } },
  { target: "body", path: "age", keyword: "minimum", params: { limit: 13 } },
];
checkEqual("valibot's issues", rules(fromValibot.issues), expected);
checkEqual(
  "arktype's issues (in its own order)",
  rules(fromArktype.issues).sort((a, b) => a.path.localeCompare(b.path)),
  [...expected].sort((a, b) => a.path.localeCompare(b.path)),
);
const fromYup = await refuse("/yup", tooLong);
checkEqual(
  "yup's issues name no rule: neither member is there",
  rules(fromYup.issues),
  [{ target: "body", path: "name" }],
);
checkEqual(
  "so the client falls back to the English message",
  fromYup.issues.map(inFrench),
  [undefined],
);

/* ------------------------------------------------------------------ */
step("a check of your own names its rule");

const coupon = await refuse("/coupon", { code: "WELCOME" });
checkEqual(
  "its keyword and params, the sent value's param dropped",
  rules(coupon.issues),
  [
    {
      target: "body",
      path: "code",
      keyword: "couponPrefix",
      params: { prefix: "SAVE" },
    },
  ],
);

/* ------------------------------------------------------------------ */
step('messages: "generic" and redactPaths keep the rule');

const generic = await app.fetch("/generic?page=0");
const genericIssues = readIssues(await generic.json());
checkEqual("the path redacted, the rule kept", rules(genericIssues), [
  { target: "query", path: "", keyword: "minimum", params: { limit: 1 } },
]);

summary();
