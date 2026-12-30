/**
 * A scope's list entries as the API carries them (@bunnery/security's
 * `ListEntry`, layers.md L3.1): one subject (an address or CIDR range, an
 * account's key, a country, an ASN), an action and its options. Account
 * entries are **keys** (`userHash`, `apiKeyHash`) as the API returns them;
 * a raw `user` or `apiKey` id exists only in an entry the operator has
 * typed and not yet saved (the control plane keys it on save), and is never
 * shown.
 */
import type { JsonObject as PolicyObject, PolicyJson } from "../policies/paths";
import type { SecurityPolicy } from "../../api/routes.gen";
import type { LISTS_TEXT } from "./listsText";
import { isObject } from "../policies/paths";

/** What a match does. */
export type ListAction = "allow" | "block" | "challenge" | "captcha" | "drop";

/** An entry's mode. */
export type ListMode = "enforce" | "dryRun" | "off";

/** One list entry as the policy holds it. */
export type PolicyListEntry = NonNullable<SecurityPolicy["lists"]>[number];

/** One list entry, with its action (which the effective policy requires of every entry). */
export type ListEntryDto = PolicyListEntry & { readonly action: ListAction };

/** The filterable kinds (ui.md §4.1). */
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** Every filterable kind, in the filter's order. */
export const ENTRY_KINDS = ["ip", "user", "apiKey", "asn", "country"] as const;

/** Each filterable kind's label, by its message key in the lists screen's text. */
export const KIND_KEYS = {
  ip: "kindIp",
  user: "kindUser",
  apiKey: "kindApiKey",
  asn: "kindAsn",
  country: "kindCountry",
} as const satisfies Readonly<
  Record<EntryKind, keyof typeof LISTS_TEXT.messages>
>;

/** The actions, in severity order. */
export const LIST_ACTIONS: readonly ListAction[] = [
  "allow",
  "captcha",
  "challenge",
  "block",
  "drop",
];

/** The modes. */
export const LIST_MODES: readonly ListMode[] = ["enforce", "dryRun", "off"];

/** The most rows one CSV import may hold (ui.md §4.1). */
export const MAX_IMPORT_ROWS = 10_000;

/** An account's key: an HMAC, 32 lower-case hex characters. */
export const ACCOUNT_KEY_RE = /^[0-9a-f]{32}$/;

/** An account id as the policy accepts it (1-256 characters, no spaces). */
export const ACCOUNT_ID_RE = /^[\w.:/@+-]{1,256}$/;

/** An ISO 8601 timestamp with its time zone written. */
export const TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** The list entries of a policy (its `lists`; an entry without an action is skipped). */
export function listsOf(policy: SecurityPolicy): ListEntryDto[] {
  return (policy.lists ?? []).filter(
    (entry): entry is ListEntryDto => entry.action !== undefined,
  );
}

/** An entry's filterable kind. */
export function entryKind(entry: ListEntryDto): EntryKind {
  if (entry.ip !== undefined) return "ip";
  if (entry.user !== undefined || entry.userHash !== undefined) return "user";
  if (entry.apiKey !== undefined || entry.apiKeyHash !== undefined)
    return "apiKey";
  if (entry.country !== undefined) return "country";
  return "asn";
}

/**
 * The value shown and searched for an entry: the address, the key, the
 * country, the ASN; `undefined` for a raw account id, which is never shown.
 */
export function shownValue(entry: ListEntryDto): string | undefined {
  if (entry.ip !== undefined) return entry.ip;
  if (entry.userHash !== undefined) return entry.userHash;
  if (entry.apiKeyHash !== undefined) return entry.apiKeyHash;
  if (entry.country !== undefined) return entry.country;
  if (entry.asn !== undefined) return String(entry.asn);
  return undefined;
}

/**
 * An entry's merge key, as the control plane's merge computes it
 * (`lib/control/merge.ts`): its `id`, else its subject and paths. A key
 * reads as its account would (`user:<key>`).
 */
export function entryKey(entry: ListEntryDto): string {
  if (typeof entry.id === "string") return entry.id;
  const paths = entry.paths === undefined ? "" : `|${entry.paths.join(",")}`;
  const pairs: readonly (readonly [string, string | number | undefined])[] = [
    ["ip", entry.ip],
    ["user", entry.user],
    ["user", entry.userHash],
    ["apiKey", entry.apiKey],
    ["apiKey", entry.apiKeyHash],
    ["country", entry.country],
    ["asn", entry.asn],
  ];
  for (const [name, value] of pairs) {
    if (value !== undefined) return `${name}:${String(value)}${paths}`;
  }
  return JSON.stringify(entry);
}

/** Whether an entry has expired at `now` (epoch ms). */
export function isExpired(entry: ListEntryDto, now: number): boolean {
  if (entry.expiresAt === undefined) return false;
  const at = Date.parse(entry.expiresAt);
  return Number.isFinite(at) && at <= now;
}

/** What changed in the lists from `before` to `after`, by entry key. */
export interface ListsDiff {
  /** Entries only in `after`. */
  readonly added: number;
  /** Entries only in `before`. */
  readonly removed: number;
  /** Entries in both, changed. */
  readonly changed: number;
}

/** Compares two lists by entry key. */
export function diffLists(
  before: readonly ListEntryDto[],
  after: readonly ListEntryDto[],
): ListsDiff {
  const old = new Map(before.map((entry) => [entryKey(entry), entry]));
  const now = new Map(after.map((entry) => [entryKey(entry), entry]));
  let added = 0;
  let changed = 0;
  for (const [key, entry] of now) {
    const was = old.get(key);
    if (was === undefined) added += 1;
    else if (stableJson(was) !== stableJson(entry)) changed += 1;
  }
  let removed = 0;
  for (const key of old.keys()) if (!now.has(key)) removed += 1;
  return { added, removed, changed };
}

/** `value` with every object's keys sorted, for comparing values. */
function sortedKeys(value: PolicyJson | undefined): PolicyJson | undefined {
  if (Array.isArray(value))
    return value.map(sortedKeys).map((item) => item ?? null);
  if (!isObject(value)) return value;
  const out: PolicyObject = {};
  for (const key of Object.keys(value).sort())
    out[key] = sortedKeys(value[key]);
  return out;
}

/** JSON with object keys sorted, for comparing values. */
export function stableJson(value: PolicyJson | undefined): string {
  return JSON.stringify(sortedKeys(value));
}

/** Whether two policies differ outside their lists. */
export function otherFieldsDiffer(
  before: SecurityPolicy,
  after: SecurityPolicy,
): boolean {
  const { lists: _before, ...restBefore } = before;
  const { lists: _after, ...restAfter } = after;
  return stableJson(restBefore) !== stableJson(restAfter);
}
