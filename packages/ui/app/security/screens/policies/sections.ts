/**
 * The policy editor's tabs, one per layer (ui.md §3, layers.md L1–L14),
 * each with the policy keys it edits, so a tab can switch to JSON over
 * exactly those keys, and every key of the policy has a tab (a test checks
 * it against the schema). How a tab edits them (the user's decision of
 * 2026-11-18): hand-built forms for rules, limits, lists, profiles, the
 * ladder, the crawler allowance and the CAPTCHA rules; forms generated from the JSON Schema
 * for the simple sections; the JSON editor for the rest.
 */

/** How a tab is built. */
export type TabKind =
  | "schema"
  | "lists"
  | "crawlers"
  | "limits"
  | "counted"
  | "rules"
  | "captcha"
  | "json";

/** A tab. */
export interface PolicyTab {
  /** Its id, in the URL's `tab`. */
  readonly id: string;
  /** Its label. */
  readonly label: string;
  /** How it is built. */
  readonly kind: TabKind;
  /** The top-level policy keys it edits. */
  readonly keys: readonly string[];
}

/** The tabs, in layer order. */
export const POLICY_TABS: readonly PolicyTab[] = [
  {
    id: "general",
    label: "General",
    kind: "schema",
    keys: ["mode", "public", "environment", "service", "keys", "state"],
  },
  {
    id: "identity",
    label: "Identity and trust",
    kind: "schema",
    keys: ["trustCheck", "internal", "serviceIdentity"],
  },
  { id: "lists", label: "Lists", kind: "lists", keys: ["lists"] },
  {
    id: "crawlers",
    label: "Crawlers",
    kind: "crawlers",
    keys: ["crawlers"],
  },
  {
    id: "connections",
    label: "Connections",
    kind: "schema",
    keys: ["concurrency", "messages"],
  },
  {
    id: "limits",
    label: "Rate limits",
    kind: "limits",
    keys: ["limits", "presets"],
  },
  {
    id: "counted",
    label: "Counted rules and ladder",
    kind: "counted",
    keys: ["countedRules", "ladder", "bans"],
  },
  { id: "shape", label: "Request shape", kind: "schema", keys: ["shape"] },
  {
    id: "rules",
    label: "Request rules",
    kind: "rules",
    keys: ["requestRules"],
  },
  {
    id: "deception",
    label: "Deception",
    kind: "schema",
    keys: ["deception"],
  },
  {
    id: "bots",
    label: "Bot signals",
    kind: "schema",
    keys: ["botSignals"],
  },
  {
    id: "signin",
    label: "Sign-in",
    kind: "schema",
    keys: ["profiles", "identifiers"],
  },
  { id: "captcha", label: "CAPTCHA", kind: "captcha", keys: ["captcha"] },
  { id: "apikeys", label: "API keys", kind: "schema", keys: ["apiKeys"] },
  { id: "json", label: "Whole policy (JSON)", kind: "json", keys: [] },
];

/** The keys no tab but the whole policy's JSON edits. */
export const JSON_ONLY_KEYS: readonly string[] = ["version"];

/** The tab with `id`, else the first. */
export function tabOf(id: string | null): PolicyTab {
  return POLICY_TABS.find((tab) => tab.id === id) ?? POLICY_TABS[0];
}

/** `policy` narrowed to `keys` (those it sets). */
export function pick(
  policy: Readonly<Record<string, unknown>> | undefined,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (policy?.[key] !== undefined) out[key] = policy[key];
  }
  return out;
}
