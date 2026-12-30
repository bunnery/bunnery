/**
 * One list entry as the operator writes it (the new-entry form, a CSV
 * row), checked the way @bunnery/security's policy schema checks it
 * (`checkEntry` in `lib/policy/schema.ts`) before anything is sent: each
 * field's problem by name, so the form flags the field and the import names
 * the line. A malformed account key is never echoed: it may be an account
 * id typed in the wrong field.
 */
import type { ListEntryDto } from "./entries";
import type { LIST_ENTRY_NEW_TEXT } from "./entryNewText";
import { getText } from "../../../kit/i18n";
import { parseCidr, WIDEST_ALLOW } from "../../components/cidr";
import {
  ACCOUNT_ID_RE,
  ACCOUNT_KEY_RE,
  LIST_ACTIONS,
  LIST_MODES,
  TIMESTAMP_RE,
} from "./entries";
import { oneOf } from "../../json";
import { LISTS_VALIDATE_TEXT } from "./text";

/** The subject kinds an entry may be written as. */
export type InputKind =
  "ip" | "user" | "userHash" | "apiKey" | "apiKeyHash" | "country" | "asn";

/** Every input kind, in the form's order. */
export const INPUT_KINDS: readonly InputKind[] = [
  "ip",
  "userHash",
  "user",
  "apiKeyHash",
  "apiKey",
  "country",
  "asn",
];

/** Each input kind's label, by its message key in the new-entry form's text. */
export const INPUT_KIND_KEYS = {
  ip: "kindIp",
  userHash: "kindUserHash",
  user: "kindUser",
  apiKeyHash: "kindApiKeyHash",
  apiKey: "kindApiKey",
  country: "kindCountry",
  asn: "kindAsn",
} as const satisfies Readonly<
  Record<InputKind, keyof typeof LIST_ENTRY_NEW_TEXT.messages>
>;

/** An entry as written. */
export interface EntryInput {
  /** The subject's kind (an {@link InputKind}; empty when not chosen). */
  kind: string;
  /** The subject's value. */
  value: string;
  /** The action (one of the lists' actions; empty when not chosen). */
  action: string;
  /** Win over a block in the same scope (allow only). */
  override: boolean;
  /** Lower scopes cannot override it. */
  locked: boolean;
  /** Route prefixes, separated by commas, semicolons or spaces; empty for every path. */
  paths: string;
  /** When it stops applying, ISO 8601 with its zone; empty for never. */
  expiresAt: string;
  /** Why it exists. */
  reason: string;
  /** The mode (one of the lists' modes); empty for the default (`enforce`). */
  mode: string;
}

/** The fields a problem can be about. */
export type EntryField = (typeof ENTRY_FIELDS)[number];

/** Every field a problem can be about, in the form's order. */
export const ENTRY_FIELDS = [
  "kind",
  "value",
  "action",
  "override",
  "paths",
  "expiresAt",
  "reason",
  "mode",
] as const;

/** A checked entry: the entry, or each field's problem. */
export type CheckedEntry =
  | { readonly ok: true; readonly entry: ListEntryDto }
  | {
      readonly ok: false;
      readonly errors: Partial<Record<EntryField, string>>;
    };

/** The longest reason accepted. */
export const MAX_REASON = 1024;

/** The problem with `value` for `kind`, or `undefined`. */
export function valueProblem(
  kind: InputKind,
  value: string,
): string | undefined {
  const t = getText(LISTS_VALIDATE_TEXT);
  const text = value.trim();
  if (text === "") return t("required");
  switch (kind) {
    case "ip": {
      const cidr = parseCidr(text);
      if (cidr === null) return t("notIp");
      if (cidr.bits === 0) return t("zeroRange");
      return undefined;
    }
    case "userHash":
    case "apiKeyHash":
      return ACCOUNT_KEY_RE.test(text)
        ? undefined
        : t(kind === "userHash" ? "notUserKey" : "notApiKeyKey");
    case "user":
    case "apiKey":
      return ACCOUNT_ID_RE.test(text)
        ? undefined
        : t(kind === "user" ? "notUserId" : "notApiKeyId");
    case "country":
      return /^[A-Z]{2}$/.test(text) ? undefined : t("notCountry");
    case "asn": {
      const digits = text.replace(/^AS/i, "");
      const asn = Number(digits);
      return /^\d{1,10}$/.test(digits) && asn <= 4_294_967_295
        ? undefined
        : t("notAsn");
    }
  }
}

/** The paths written in `text`. */
export function splitPaths(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((path) => path.trim())
    .filter((path) => path !== "");
}

/** Checks `input`; see the module's description. */
export function checkEntry(input: EntryInput): CheckedEntry {
  const t = getText(LISTS_VALIDATE_TEXT);
  const errors: Partial<Record<EntryField, string>> = {};
  const value = input.value.trim();
  const kind = oneOf(INPUT_KINDS, input.kind);
  if (kind === undefined) errors.kind = t("required");
  else {
    const problem = valueProblem(kind, value);
    if (problem !== undefined) errors.value = problem;
  }
  const action = oneOf(LIST_ACTIONS, input.action);
  if (action === undefined) errors.action = t("required");
  else if (action === "allow") {
    if (kind === "country") errors.action = t("countryAllow");
    if (kind === "ip" && errors.value === undefined) {
      const cidr = parseCidr(value)!;
      if (cidr.bits < WIDEST_ALLOW[cidr.family])
        errors.value = t("allowTooWide", {
          bits: WIDEST_ALLOW[cidr.family],
        });
    }
  }
  if (input.override && action !== "allow")
    errors.override = t("overrideAllowOnly");
  const paths = splitPaths(input.paths);
  if (paths.length > 64) errors.paths = t("tooManyPaths");
  else if (paths.some((path) => !path.startsWith("/") || path.length > 1024))
    errors.paths = t("pathSlash");
  const expiresAt = input.expiresAt.trim();
  if (
    expiresAt !== "" &&
    !(TIMESTAMP_RE.test(expiresAt) && Number.isFinite(Date.parse(expiresAt)))
  ) {
    errors.expiresAt = t("notTimestamp");
  }
  if (input.reason.length > MAX_REASON)
    errors.reason = t("reasonTooLong", { max: MAX_REASON });
  const mode = oneOf(LIST_MODES, input.mode);
  if (input.mode !== "" && mode === undefined)
    errors.mode = t("modeOneOf", { modes: LIST_MODES.join(", ") });
  if (
    Object.keys(errors).length > 0 ||
    kind === undefined ||
    action === undefined
  )
    return { ok: false, errors };
  const subject =
    kind === "asn"
      ? { asn: Number(value.replace(/^AS/i, "")) }
      : { [kind]: value };
  const entry: ListEntryDto = {
    ...subject,
    action,
    ...(input.override ? { override: true } : {}),
    ...(input.locked ? { locked: true } : {}),
    ...(paths.length === 0 ? {} : { paths }),
    ...(expiresAt === "" ? {} : { expiresAt }),
    ...(mode === undefined || mode === "enforce" ? {} : { mode }),
    ...(input.reason.trim() === "" ? {} : { reason: input.reason.trim() }),
  };
  return { ok: true, entry };
}

/** An empty input. */
export function emptyInput(): EntryInput {
  return {
    kind: "ip",
    value: "",
    action: "block",
    override: false,
    locked: false,
    paths: "",
    expiresAt: "",
    reason: "",
    mode: "",
  };
}
