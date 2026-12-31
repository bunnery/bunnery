/** The ban form's fields, pre-fill (the URL contract) and checks. */
import type { BAN_FORM_TEXT } from "./banNewText";
import { parseAddressOrRange } from "../../components/addresses";
import { oneOf } from "../../json";

/** The subject fields the form takes, and the pre-fill parameters among them. */
export type SubjectField = (typeof SUBJECT_FIELDS)[number];

/** Every subject field, in the form's order. */
export const SUBJECT_FIELDS = [
  "ip",
  "user",
  "apiKey",
  "userHash",
  "apiKeyHash",
] as const;

/** A key of the form's field messages. */
type FieldKey = keyof typeof BAN_FORM_TEXT.messages;

/** Each field's label: its message's key. */
export const FIELD_LABELS = {
  ip: "ip",
  user: "user",
  apiKey: "apiKey",
  userHash: "userHash",
  apiKeyHash: "apiKeyHash",
} as const satisfies Readonly<Record<SubjectField, FieldKey>>;

/** Each field's example: its message's key. */
export const FIELD_PLACEHOLDERS = {
  ip: "ipPlaceholder",
  user: "userPlaceholder",
  apiKey: "apiKeyPlaceholder",
  userHash: "hashPlaceholder",
  apiKeyHash: "hashPlaceholder",
} as const satisfies Readonly<Record<SubjectField, FieldKey>>;

/** The durations offered; `permanent` sends `null`. */
export const DURATIONS = ["1h", "24h", "7d", "30d", "permanent"] as const;

/** Whether `value` is valid for `field` as typed (the API checks again). */
export function validSubject(field: SubjectField, value: string): boolean {
  const text = value.trim();
  if (field === "userHash" || field === "apiKeyHash")
    return /^[\da-f]{32}$/.test(text);
  if (field === "ip") {
    // A range must be narrower than its whole family (the API refuses /0).
    const parsed = parseAddressOrRange(text);
    return parsed !== null && parsed.bits >= 1;
  }
  return text.length > 0 && text.length <= 512;
}

/** The pre-filled action: `challenge` or `captcha` when the URL names one, else `ban`. */
function actionOf(value: string | null): "ban" | "challenge" | "captcha" {
  return value === "challenge" || value === "captcha" ? value : "ban";
}

/** What the URL pre-fills: the subject field and value (flagged when bad), and the rest. */
export function prefillOf(search: string): {
  field: SubjectField;
  value: string;
  flagged: boolean;
  action: "ban" | "challenge" | "captcha";
  duration: (typeof DURATIONS)[number];
  reason: string;
} {
  const params = new URLSearchParams(search);
  const given = (["ip", "userHash", "apiKeyHash"] as const).filter((name) =>
    params.has(name),
  );
  const field: SubjectField = given[0] ?? "ip";
  const raw = given[0] === undefined ? "" : (params.get(given[0]) ?? "");
  const flagged = given.length > 1 || (raw !== "" && !validSubject(field, raw));
  const duration = params.get("duration");
  return {
    field,
    value: flagged ? "" : raw,
    flagged,
    action: actionOf(params.get("action")),
    duration: oneOf(DURATIONS, duration) ?? "24h",
    reason: (params.get("reason") ?? "").slice(0, 500),
  };
}
