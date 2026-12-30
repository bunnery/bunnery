/**
 * The better-auth plugin `authFields().plugin()` returns: before
 * `/sign-up/email` and `/update-user` it checks every declared field the
 * request carries at once (better-auth's own validators stop at the first,
 * and do not name it), and checks `unique` fields against the other users,
 * which a better-auth validator cannot (it must be synchronous). A refusal
 * is `400 { code: "VALIDATION_ERROR", message, fields: [{ name, message }] }`.
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import type { Where } from "@better-auth/core/db/adapter";
import { isArray } from "@bunnery/common/lib/utils/native";
import type { AuthUiField } from "../ui/types";
import type { FieldCheck, FieldChecker } from "./rules";
import { createAuthMiddleware } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
import { getSessionFromCtx } from "better-auth/api";

/** The id the plugin has in `auth.options.plugins`. */
export const FIELDS_PLUGIN_ID = "bun-auth-fields";

/** The paths the plugin checks. */
const SIGN_UP = "/sign-up/email";
const UPDATE_USER = "/update-user";

/** The message for a field the profile page shows but may not change. */
const NOT_CHANGEABLE = "This can't be changed here.";

/** One wrong field, as the answer names it. */
interface WrongField {
  /** The field's name. */
  readonly name: string;
  /** What to do about it. */
  readonly message: string;
}

/** What the plugin reads of one field on each request. */
interface Row {
  /** The field's name. */
  readonly name: string;
  /** Its compiled checker. */
  readonly check: FieldChecker;
  /** Whether sign-up takes it. */
  readonly signUp: boolean;
  /** Whether a missing value takes a default. */
  readonly hasDefault: boolean;
  /** Whether a profile save may change it. */
  readonly editable: boolean;
  /** Whether no two users may share its value. */
  readonly unique: boolean;
  /** The message when another user has the value. */
  readonly uniqueMessage: string;
}

/**
 * Builds the plugin over the declared fields and their compiled checkers.
 * Typed as better-auth's `BetterAuthPlugin`: the inferred type names
 * better-call's middleware types, a package an app does not depend on.
 */
export function fieldsPlugin(
  fields: readonly AuthUiField[],
  checkers: ReadonlyMap<string, FieldChecker>,
): BetterAuthPlugin {
  // One fixed-shape row per field, read once here rather than per request.
  const rows: Row[] = [];
  for (const field of fields) {
    const row: Row = {
      name: field.name,
      check: checkers.get(field.name)!,
      signUp: field.signUp,
      hasDefault: field.defaultValue !== null,
      editable: field.profile === "edit",
      unique: field.unique,
      uniqueMessage: field.messages.unique,
    };
    rows.push(row);
  }
  const handler = createAuthMiddleware(async (ctx) => {
    const signingUp = ctx.path === SIGN_UP;
    const body = readBody(ctx.body);
    const wrong: WrongField[] = [];
    const taken: { name: string; value: Where["value"]; message: string }[] =
      [];
    for (const row of rows) {
      const given = Object.getOwnPropertyDescriptor(body, row.name);
      const missing = given?.value === undefined;
      if (signingUp) {
        if (!row.signUp) continue;
        // A missing field with a default gets it, as better-auth gives it.
        if (missing && row.hasDefault) continue;
      } else {
        if (missing) continue;
        if (!row.editable) {
          wrong.push({ name: row.name, message: NOT_CHANGEABLE });
          continue;
        }
      }
      const checked = row.check(given?.value);
      if (checked.message !== null) {
        wrong.push({ name: row.name, message: checked.message });
      } else if (
        row.unique &&
        checked.value !== null &&
        isWhereValue(checked.value)
      ) {
        taken.push({
          name: row.name,
          value: checked.value,
          message: row.uniqueMessage,
        });
      }
    }
    if (taken.length > 0) {
      const me = signingUp
        ? null
        : ((await getSessionFromCtx(ctx))?.user.id ?? null);
      for (const { name, value, message } of taken) {
        const found = await ctx.context.adapter.findOne<{ id: string }>({
          model: "user",
          where: [{ field: name, value }],
        });
        if (found !== null && found.id !== me) wrong.push({ name, message });
      }
    }
    if (wrong.length === 0) return;
    throw new APIError("BAD_REQUEST", {
      code: "VALIDATION_ERROR",
      message: wrong[0].message,
      fields: wrong,
    });
  });
  return {
    id: FIELDS_PLUGIN_ID,
    hooks: {
      before: [
        {
          matcher: (ctx: { path?: string }) =>
            ctx.path === SIGN_UP || ctx.path === UPDATE_USER,
          handler,
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

/** A request's body as a record: the object it is, or an empty one. */
function readBody(body: unknown): object {
  return typeof body === "object" && body !== null ? body : {};
}

/**
 * Whether a checked value is one better-auth's adapter can look a user up
 * by: text, a number, a boolean, a date, or a list of text or numbers.
 */
function isWhereValue(value: FieldCheck["value"]): value is Where["value"] {
  return (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value instanceof Date ||
    value === null ||
    (isArray(value) &&
      (value.every((item) => typeof item === "string") ||
        value.every((item) => typeof item === "number")))
  );
}
