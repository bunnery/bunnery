/**
 * `authFields(declarations)`: the app's own user fields declared once, with
 * their presentation and rules, turned into better-auth's `additionalFields`
 * (each with a validator enforcing every rule, since better-auth 1.7 stores
 * a field's value whatever its declared type), a plugin that checks every
 * field of a sign-up or profile save at once and answers which are wrong,
 * and the description the sign-in pages show and check them by.
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import type { StandardSchemaV1 } from "@bunnery/common";
import type { DBFieldAttribute } from "better-auth/db";
import type { AuthUiField } from "../ui/types";
import type { FieldChecker, FieldSchemaOutput } from "./rules";
import { isArray } from "@bunnery/common/lib/utils/native";
import { ConfigError } from "@bunnery/common/lib/errors";
import {
  defaultMessages,
  labelFromName,
  placeholderForType,
  TEXT_TYPES,
} from "../ui/fieldText";
import type { MarkedField } from "../ui/marker";
import { AUTH_FIELD_MARKER } from "../ui/marker";
import { fieldsPlugin } from "./plugin";
import { compileField, isDate } from "./rules";

/** The field types, in the order the docs list them. */
const TYPES = [
  "text",
  "textarea",
  "email",
  "url",
  "tel",
  "integer",
  "number",
  "boolean",
  "select",
  "multiselect",
  "date",
] as const;

/** A field's type. */
type FieldType = (typeof TYPES)[number];

/** The message keys a declaration may replace. */
const MESSAGE_KEYS = [
  "required",
  "type",
  "minLength",
  "maxLength",
  "pattern",
  "min",
  "max",
  "step",
  "unique",
] as const;

/** Every key a declaration may have. */
const KEYS = new Set([
  "type",
  "label",
  "placeholder",
  "help",
  "required",
  "defaultValue",
  "options",
  "minLength",
  "maxLength",
  "pattern",
  "patternMessage",
  "min",
  "max",
  "step",
  "schema",
  "unique",
  "signUp",
  "profile",
  "autocomplete",
  "inputMode",
  "messages",
]);

/** A message's translation key: a namespace and a key, as @bunnery/i18n names one. */
const MESSAGE_KEY = /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)*\.[a-zA-Z]\w*$/;

/** A field name better-auth can store: a JavaScript identifier. */
const NAME = /^[a-z_]\w*$/i;

/** The user fields better-auth or its common plugins already have. */
const RESERVED = new Set([
  "id",
  "name",
  "email",
  "emailVerified",
  "image",
  "createdAt",
  "updatedAt",
  "password",
  "role",
  "banned",
  "banReason",
  "banExpires",
  "username",
  "displayUsername",
  "phoneNumber",
  "phoneNumberVerified",
  "twoFactorEnabled",
]);

/**
 * One of the app's own user fields: how the sign-up and profile forms show
 * it, and the rules both the form and the server enforce.
 */
export interface AuthFieldDeclaration {
  /**
   * How it is shown and the type its value has: `text`, `textarea`, `email`,
   * `url`, `tel` (stored as strings), `integer`, `number`, `boolean` (a
   * checkbox), `select` (one of `options`), `multiselect` (several, stored as
   * a string array), `date` (`YYYY-MM-DD`, stored as a date).
   */
  readonly type: FieldType;
  /** The label beside the input. Defaults to one made from the name (`companyName` → `Company name`). */
  readonly label?: string;
  /** A realistic example in the format expected (`Example Org`). Defaults to the type's own example where it has one (`you@example.com` for `email`). */
  readonly placeholder?: string;
  /** Help text under the input. */
  readonly help?: string;
  /** Whether sign-up needs a value; for a `boolean`, that it is checked. Default `false`. */
  readonly required?: boolean;
  /** The value a new user starts with when none is sent, of the field's type. */
  readonly defaultValue?: string | number | boolean | readonly string[];
  /** The choices of a `select` or `multiselect`, in order. Required for those two, refused for the others. */
  readonly options?: readonly {
    /** The stored value. */
    readonly value: string;
    /** What the person reads. */
    readonly label: string;
  }[];
  /** The fewest characters of a text type, counted in code points. */
  readonly minLength?: number;
  /** The most characters of a text type, counted in code points. */
  readonly maxLength?: number;
  /** A regular expression a text type must match (unanchored, tested with the `u` flag; a `RegExp` may carry no other flag). */
  readonly pattern?: string | RegExp;
  /** The message when `pattern` does not match. Default "This doesn't match the format asked for." */
  readonly patternMessage?: string;
  /** The smallest `integer` or `number`, or the earliest `date` (`YYYY-MM-DD`). */
  readonly min?: number | string;
  /** The largest `integer` or `number`, or the latest `date` (`YYYY-MM-DD`). */
  readonly max?: number | string;
  /** A number's step above `min` (or above 0). */
  readonly step?: number;
  /**
   * Any synchronous Standard Schema (zod, valibot, arktype, …), for a rule the
   * keys above cannot say; run on the server after them, on a value that
   * passed. The sign-in pages cannot run it, so its refusal shows after the
   * form is sent.
   */
  readonly schema?: StandardSchemaV1;
  /** Whether no other user may have the same value (a handle). The plugin checks it; better-auth's schema marks the column unique. Default `false`. */
  readonly unique?: boolean;
  /** Whether the sign-up form shows it. Default `true`. */
  readonly signUp?: boolean;
  /** Whether the profile page lets the person change it (`"edit"`, the default), only shows it (`"show"`), or leaves it out (`false`, and better-auth does not return it). */
  readonly profile?: "edit" | "show" | false;
  /** The input's `autocomplete` token (`organization`, `tel`, …). */
  readonly autocomplete?: string;
  /** The input's `inputmode` (`numeric`, `email`, …). */
  readonly inputMode?: string;
  /**
   * Replacements for the default message of each rule, used by the form and
   * the server alike: an English string, or a translation key the sign-in
   * pages and clients look up in the reader's language,
   * `{ key: "app.fields.companyTooLong" }`, with the English to show where
   * the language has no text for it (`message`, by default the rule's
   * default message). The server answers the key beside the English, with
   * the rule's values (`{ limit: 80 }`).
   */
  readonly messages?: Partial<
    Record<
      (typeof MESSAGE_KEYS)[number],
      | string
      | {
          /** The message's translation key: a namespace and a key, dot-separated (`app.fields.companyTooLong`). */
          readonly key: string;
          /** The English, for a reader whose language has no text for the key. Default: the rule's default message. */
          readonly message?: string;
        }
    >
  >;
}

/** better-auth's storage type for each field type. */
type StoredType<D extends AuthFieldDeclaration> = D["type"] extends
  "text" | "textarea" | "email" | "url" | "tel"
  ? "string"
  : D["type"] extends "integer" | "number"
    ? "number"
    : D["type"] extends "boolean"
      ? "boolean"
      : D["type"] extends "date"
        ? "date"
        : D["type"] extends "multiselect"
          ? "string[]"
          : D["options"] extends readonly { readonly value: infer V }[]
            ? V extends string
              ? V[]
              : "string"
            : "string";

/** The better-auth field entry {@link authFields} makes for a declaration. */
type FieldEntry<D extends AuthFieldDeclaration> = Omit<
  DBFieldAttribute,
  "type" | "required" | "input" | "returned" | "defaultValue"
> & {
  /** better-auth's storage type. */
  type: StoredType<D>;
  /** Whether a new user needs a value. */
  required: D["required"] extends true ? true : false;
  /** Whether a client may send it. */
  input: boolean;
  /** Whether better-auth returns it. */
  returned: D["profile"] extends false ? false : true;
  /** The value a new user starts with. */
  defaultValue?: D extends { readonly defaultValue: infer V }
    ? D["type"] extends "date"
      ? Date
      : V extends string | number | boolean
        ? V
        : string[]
    : undefined;
};

/** What {@link authFields} returns. */
export interface AuthFields<
  D extends Record<string, AuthFieldDeclaration> = Record<
    string,
    AuthFieldDeclaration
  >,
> {
  /** better-auth's `user.additionalFields`: each entry with a validator enforcing every rule. */
  readonly additionalFields: { [K in keyof D]: FieldEntry<D[K]> };
  /**
   * A better-auth plugin for the app's `plugins`: it checks every declared
   * field of `/sign-up/email` and `/update-user` at once, answering `400`
   * with `{ code: "VALIDATION_ERROR", message, fields: [{ name, message,
   * keyword, key?, params? }] }` so a form marks each wrong field (the
   * English message, the rule broken, the app's translation key for it and
   * the rule's values), and checks `unique` fields against the other users.
   */
  readonly plugin: () => BetterAuthPlugin;
  /** The fields as the sign-in pages show and check them. */
  readonly description: readonly AuthUiField[];
}

/** Whether `value` is a Standard Schema: an object whose `~standard` has a `validate` function. */
function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  if (typeof value !== "object" || value === null || !("~standard" in value)) {
    return false;
  }
  const standard = value["~standard"];
  return (
    typeof standard === "object" &&
    standard !== null &&
    "validate" in standard &&
    typeof standard.validate === "function"
  );
}

/** A declaration error, naming the field. */
function refuse<TValue>(name: string, message: string, value?: TValue): never {
  throw new ConfigError(`authFields(): ${name}: ${message}`, {
    field: name,
    ...(value === undefined ? {} : { value }),
  });
}

/** `value` when it is a non-empty string, else refuses. */
function readOptionalText(
  name: string,
  key: string,
  value: unknown,
): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.trim() === "") {
    refuse(name, `${key} must be a non-empty string`, value);
  }
  return value;
}

/** A whole number of at least 0, or `null`. */
function readOptionalCount(
  name: string,
  key: string,
  value: unknown,
): number | null {
  if (value === undefined) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    refuse(name, `${key} must be a whole number of at least 0`, value);
  }
  return value;
}

/** Checks one declaration and returns its description. */
function describeDeclaration(
  name: string,
  declaration: AuthFieldDeclaration,
): AuthUiField {
  if (!NAME.test(name)) {
    refuse(
      name,
      "the name must be a JavaScript identifier (letters, digits and _)",
    );
  }
  if (RESERVED.has(name)) {
    refuse(
      name,
      "better-auth or one of its plugins already has a user field of this name",
    );
  }
  if (typeof declaration !== "object" || declaration === null) {
    refuse(name, "must be an object");
  }
  const unknownKeys = Object.keys(declaration).filter((key) => !KEYS.has(key));
  if (unknownKeys.length > 0) {
    refuse(
      name,
      `unknown key${unknownKeys.length === 1 ? "" : "s"} ${unknownKeys.join(", ")}`,
    );
  }
  const type = declaration.type;
  if (!TYPES.some((known) => known === type)) {
    refuse(name, `type must be one of ${TYPES.join(", ")}`, type);
  }
  const isText = TEXT_TYPES.has(type);
  const numeric = type === "integer" || type === "number";
  const choice = type === "select" || type === "multiselect";

  const label =
    readOptionalText(name, "label", declaration.label) ?? labelFromName(name);
  const help = readOptionalText(name, "help", declaration.help);
  const autocomplete = readOptionalText(
    name,
    "autocomplete",
    declaration.autocomplete,
  );
  const inputMode = readOptionalText(name, "inputMode", declaration.inputMode);

  for (const key of ["required", "unique", "signUp"] as const) {
    if (
      declaration[key] !== undefined &&
      typeof declaration[key] !== "boolean"
    ) {
      refuse(name, `${key} must be a boolean`, declaration[key]);
    }
  }
  const required = declaration.required === true;
  const unique = declaration.unique === true;
  if (unique && !isText && !numeric) {
    refuse(name, "unique belongs to the text and number types");
  }
  const signUp = declaration.signUp ?? true;
  const profile = declaration.profile ?? "edit";
  if (profile !== "edit" && profile !== "show" && profile !== false) {
    refuse(name, 'profile must be "edit", "show" or false', profile);
  }

  let options: AuthUiField["options"] = null;
  if (choice) {
    const given = declaration.options;
    if (!isArray(given) || given.length === 0) {
      refuse(name, `a ${type} needs options: [{ value, label }, …]`);
    }
    const values = new Set<string>();
    options = given.map((option) => {
      const value =
        typeof option === "object" && option !== null && "value" in option
          ? option.value
          : undefined;
      const optionLabel =
        typeof option === "object" && option !== null && "label" in option
          ? option.label
          : undefined;
      if (
        typeof value !== "string" ||
        value === "" ||
        typeof optionLabel !== "string" ||
        optionLabel.trim() === ""
      ) {
        refuse(
          name,
          "each option must be { value, label }, both non-empty strings",
          option,
        );
      }
      if (values.has(value))
        refuse(name, `the option ${value} is listed twice`);
      values.add(value);
      return { value, label: optionLabel };
    });
  } else if (declaration.options !== undefined) {
    refuse(name, "options belong to a select or multiselect");
  }

  const minLength = readOptionalCount(name, "minLength", declaration.minLength);
  const maxLength = readOptionalCount(name, "maxLength", declaration.maxLength);
  if ((minLength !== null || maxLength !== null) && !isText) {
    refuse(name, "minLength and maxLength belong to the text types");
  }
  if (minLength !== null && maxLength !== null && minLength > maxLength) {
    refuse(name, "minLength may not exceed maxLength");
  }

  let pattern: string | null = null;
  if (declaration.pattern !== undefined) {
    if (!isText) refuse(name, "pattern belongs to the text types");
    const given = declaration.pattern;
    if (given instanceof RegExp) {
      if (given.flags !== "" && given.flags !== "u") {
        refuse(
          name,
          "pattern may carry no flag but u: the form tests it with u",
          given.flags,
        );
      }
      pattern = given.source;
    } else if (typeof given === "string" && given !== "") {
      pattern = given;
    } else {
      refuse(name, "pattern must be a RegExp or a non-empty string", given);
    }
    try {
      void new RegExp(pattern, "u");
    } catch {
      refuse(
        name,
        "pattern is not a valid regular expression with the u flag",
        pattern,
      );
    }
  }
  const patternMessage = readOptionalText(
    name,
    "patternMessage",
    declaration.patternMessage,
  );
  if (patternMessage !== null && pattern === null) {
    refuse(name, "patternMessage needs a pattern");
  }

  let min: number | string | null = null;
  let max: number | string | null = null;
  for (const key of ["min", "max"] as const) {
    const given = declaration[key];
    if (given === undefined) continue;
    if (numeric) {
      if (typeof given !== "number" || !Number.isFinite(given)) {
        refuse(name, `${key} must be a finite number`, given);
      }
      if (type === "integer" && !Number.isSafeInteger(given)) {
        refuse(name, `${key} of an integer must be a whole number`, given);
      }
    } else if (type === "date") {
      if (typeof given !== "string" || !isDate(given)) {
        refuse(name, `${key} of a date must be YYYY-MM-DD`, given);
      }
    } else {
      refuse(name, `${key} belongs to integer, number and date`);
    }
    if (key === "min") min = given;
    else max = given;
  }
  if (min !== null && max !== null && min > max) {
    refuse(name, "min may not exceed max");
  }
  let step: number | null = null;
  if (declaration.step !== undefined) {
    if (!numeric) refuse(name, "step belongs to integer and number");
    if (
      typeof declaration.step !== "number" ||
      !(declaration.step > 0) ||
      !Number.isFinite(declaration.step)
    ) {
      refuse(name, "step must be a number above 0", declaration.step);
    }
    if (type === "integer" && !Number.isSafeInteger(declaration.step)) {
      refuse(
        name,
        "step of an integer must be a whole number",
        declaration.step,
      );
    }
    step = declaration.step;
  }

  const schema = declaration.schema;
  if (schema !== undefined && !isStandardSchema(schema)) {
    refuse(name, "schema must be a Standard Schema (zod, valibot, arktype, …)");
  }

  if (required && !signUp && declaration.defaultValue === undefined) {
    refuse(
      name,
      "a required field needs signUp, or a defaultValue: sign-up could never give it",
    );
  }

  const defaults = defaultMessages(type, label, {
    minLength,
    maxLength,
    min,
    max,
    step,
  });
  const replaced = declaration.messages ?? {};
  if (typeof replaced !== "object" || replaced === null) {
    refuse(name, "messages must be an object");
  }
  for (const key of Object.keys(replaced)) {
    if (!MESSAGE_KEYS.some((known) => known === key)) {
      refuse(
        name,
        `messages: unknown key ${key} (known: ${MESSAGE_KEYS.join(", ")})`,
      );
    }
  }
  const worded: Partial<Record<(typeof MESSAGE_KEYS)[number], string>> = {};
  const messageKeys: Partial<Record<(typeof MESSAGE_KEYS)[number], string>> =
    {};
  for (const rule of MESSAGE_KEYS) {
    const value = replaced[rule];
    if (value === undefined) continue;
    if (
      typeof value === "string" ||
      typeof value !== "object" ||
      value === null
    ) {
      const text = readOptionalText(name, `messages.${rule}`, value);
      if (text !== null) worded[rule] = text;
      continue;
    }
    const extra = Object.keys(value).filter(
      (member) => member !== "key" && member !== "message",
    );
    if (extra.length > 0) {
      refuse(
        name,
        `messages.${rule}: unknown key${extra.length === 1 ? "" : "s"} ${extra.join(", ")} (known: key, message)`,
      );
    }
    if (typeof value.key !== "string" || !MESSAGE_KEY.test(value.key)) {
      refuse(
        name,
        `messages.${rule}.key must be a namespace and a key, dot-separated (app.fields.companyTooLong)`,
        value.key,
      );
    }
    messageKeys[rule] = value.key;
    const text = readOptionalText(
      name,
      `messages.${rule}.message`,
      value.message,
    );
    if (text !== null) worded[rule] = text;
  }
  const messages: AuthUiField["messages"] = {
    ...defaults,
    ...(patternMessage === null ? {} : { pattern: patternMessage }),
    ...worded,
  };

  const placeholder =
    readOptionalText(name, "placeholder", declaration.placeholder) ??
    placeholderForType(type, min);

  const field: { -readonly [K in keyof AuthUiField]: AuthUiField[K] } = {
    name,
    type,
    label,
    placeholder,
    help,
    required,
    defaultValue: null,
    options,
    minLength,
    maxLength,
    pattern,
    min,
    max,
    step,
    unique,
    signUp,
    profile,
    autocomplete,
    inputMode,
    enforced: true,
    messages,
    ...(Object.keys(messageKeys).length === 0 ? {} : { messageKeys }),
  };

  if (declaration.defaultValue !== undefined) {
    // The default must pass the field's own rules, so a form starting with it is valid.
    const checked = compileField(
      field,
      undefined,
      false,
    )(declaration.defaultValue);
    if (checked.message !== null) {
      refuse(
        name,
        `defaultValue breaks the field's rules: ${checked.message}`,
        declaration.defaultValue,
      );
    }
    const value = declaration.defaultValue;
    field.defaultValue = isArray(value) ? [...value] : value;
  }
  return field;
}

/** The better-auth field entry {@link authFields} makes, carrying its description. */
type MarkedFieldEntry = DBFieldAttribute & MarkedField;

/** The entries {@link authFields} built, as the declarations' literal types describe them. */
function entriesOf<D extends Record<string, AuthFieldDeclaration>>(
  entries: Record<string, MarkedFieldEntry>,
): AuthFields<D>["additionalFields"] {
  const built: object = entries;
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- authFields()'s entries: each is built from its declaration, whose literal types the mapped type computes
  return built as AuthFields<D>["additionalFields"];
}

/** Freezes `value` and everything in it. */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/** better-auth's storage type of a field. */
function storedType(field: AuthUiField): DBFieldAttribute["type"] {
  switch (field.type) {
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "date":
      return "date";
    case "multiselect":
      return "string[]";
    case "select":
      return (field.options ?? []).map((option) => option.value);
    default:
      return "string";
  }
}

/**
 * Declares the app's own user fields once, for better-auth and the sign-in
 * pages alike. Each declaration names a type, the presentation (label,
 * placeholder, help) and the rules (required, options, lengths, pattern,
 * range, step, a schema of the app's, unique). Returns:
 *
 * - `additionalFields`, for `betterAuth({ user: { additionalFields } })`:
 *   each entry with a validator that enforces every rule, so a wrong-typed
 *   value is refused on every adapter (better-auth 1.7 stores a field's value
 *   whatever its declared type);
 * - `plugin()`, for `plugins`: every field of a sign-up or profile save
 *   checked at once, the wrong ones named in the `400`, and `unique` checked;
 * - `description`, which `describeAuth()` finds on its own.
 *
 * ```ts
 * const profile = authFields({
 *   company: { type: "text", label: "Company", placeholder: "Example Org", maxLength: 80 },
 *   seats: { type: "integer", label: "Seats", placeholder: "5", min: 1, max: 500 },
 * });
 * const auth = betterAuth({ user: { additionalFields: profile.additionalFields }, plugins: [profile.plugin()] });
 * ```
 *
 * @throws @bunnery/common's `ConfigError` for a declaration that cannot work,
 * naming the field.
 */
export function authFields<
  const D extends Record<string, AuthFieldDeclaration>,
>(declarations: D): AuthFields<D> {
  if (
    typeof declarations !== "object" ||
    declarations === null ||
    Array.isArray(declarations)
  ) {
    throw new ConfigError(
      "authFields() needs an object of field declarations",
      {},
    );
  }
  const description: AuthUiField[] = [];
  const checkers = new Map<string, FieldChecker>();
  const additionalFields: Record<string, MarkedFieldEntry> = {};
  for (const [name, declaration] of Object.entries(declarations)) {
    const field = deepFreeze(describeDeclaration(name, declaration));
    const checker = compileField(field, declaration.schema);
    description.push(field);
    checkers.set(name, checker);
    const validator: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "bunnery",
        validate(value: unknown): StandardSchemaV1.Result<FieldSchemaOutput> {
          const checked = checker(value);
          return checked.message === null
            ? { value: checked.value }
            : { issues: [{ message: checked.message }] };
        },
      },
    };
    additionalFields[name] = {
      type: storedType(field),
      required: field.required,
      input: field.signUp || field.profile === "edit",
      returned: field.profile !== false,
      ...(field.defaultValue === null
        ? {}
        : {
            // better-auth stores a default as given, unvalidated: a date as a Date.
            defaultValue:
              field.type === "date"
                ? new Date(`${String(field.defaultValue)}T00:00:00.000Z`)
                : isArray(field.defaultValue)
                  ? [...field.defaultValue]
                  : field.defaultValue,
          }),
      ...(field.unique ? { unique: true } : {}),
      validator: { input: validator },
      [AUTH_FIELD_MARKER]: field,
    };
  }
  const frozen = Object.freeze([...description]);
  return Object.freeze({
    additionalFields: entriesOf<D>(additionalFields),
    plugin: () => fieldsPlugin(frozen, checkers),
    description: frozen,
  });
}
