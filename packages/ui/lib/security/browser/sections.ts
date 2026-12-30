/**
 * The security UI's sections, the list its own nav reads
 * (`app/security/layout/nav.ts`) and a host's side menu is built
 * from. Each names the permission it needs on the scope on
 * screen, a @bunnery/security `SecurityApiPermission` (spelled out here, so this
 * browser-safe entry imports no domain package; `app/security`'s type test
 * holds each to that union). Filter it with `sectionsFor`.
 */
import type { SecurityUiMessageKey } from "./messages.gen";
import type { ConfigFail } from "../../kit/browser/mountPath";
import type { UiSection } from "../../kit/browser/sections";
import { sectionLabelsOf } from "../../kit/browser/sectionLabels";

/** The security UI's sections, in nav order. */
export const SECURITY_SECTIONS = Object.freeze([
  { id: "analytics", label: "Analytics", path: "/", needs: "analytics:read" },
  {
    id: "services",
    label: "Services",
    path: "/services",
    needs: "services:read",
  },
  {
    id: "policies",
    label: "Policies",
    path: "/policies",
    needs: "policy:read",
  },
  { id: "rules", label: "Rules", path: "/rules", needs: "policy:read" },
  { id: "lists", label: "Lists", path: "/lists", needs: "policy:read" },
  { id: "bans", label: "Bans", path: "/bans", needs: "bans:read" },
  { id: "events", label: "Events", path: "/events", needs: "analytics:read" },
  { id: "audit", label: "Audit", path: "/audit", needs: "audit:read" },
  {
    id: "approvals",
    label: "Approvals",
    path: "/approvals",
    needs: "approvals:read",
  },
  { id: "agents", label: "Agents", path: "/agents", needs: "agents:read" },
  {
    id: "partners",
    label: "Partners",
    path: "/partners",
    needs: "partners:read",
  },
  { id: "alerts", label: "Alerts", path: "/alerts", needs: "alerts:read" },
  {
    id: "sessions",
    label: "Sessions",
    path: "/sessions",
    needs: "sessions:write",
  },
  { id: "api", label: "API reference", path: "/api", needs: null },
] as const satisfies readonly UiSection[]);

/** One of {@link SECURITY_SECTIONS}. */
export type SecuritySection = (typeof SECURITY_SECTIONS)[number];

/** A permission one of {@link SECURITY_SECTIONS} needs. */
export type SecuritySectionPermission = NonNullable<SecuritySection["needs"]>;

/** A section's id: what the `sections` option names. */
export type SecurityUiSectionId = SecuritySection["id"];

/** Every section, on: what the `sections` option starts from. */
function everySectionOn(): Record<SecurityUiSectionId, boolean> {
  return {
    analytics: true,
    services: true,
    policies: true,
    rules: true,
    lists: true,
    bans: true,
    events: true,
    audit: true,
    approvals: true,
    agents: true,
    partners: true,
    alerts: true,
    sessions: true,
    api: true,
  };
}

/** Whether `id` names one of {@link SECURITY_SECTIONS}. */
function isSectionId(id: string): id is SecurityUiSectionId {
  return SECURITY_SECTIONS.some((section) => section.id === id);
}

/**
 * Checks the `sections` option: an object of section ids and booleans, at
 * least one section left on. Returns every id with its setting (on unless
 * `false`). Unset is every section on.
 *
 * @param value The option as the host passed it.
 * @param fail Builds the caller's own error (`ConfigError`, a mount's `TypeError`).
 */
export function resolveSecuritySections(
  value: Partial<Readonly<Record<SecurityUiSectionId, boolean>>> | undefined,
  fail: ConfigFail,
): Readonly<Record<SecurityUiSectionId, boolean>> {
  const sections = everySectionOn();
  if (value === undefined) return Object.freeze(sections);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw fail("sections must be an object of section ids and booleans", {
      sections: value,
    });
  }
  for (const [id, shown] of Object.entries(value)) {
    if (!isSectionId(id)) {
      throw fail(
        `sections.${id} is not a section: use ${SECURITY_SECTIONS.map((section) => section.id).join(", ")}`,
        { section: id },
      );
    }
    if (shown === undefined) continue;
    if (typeof shown !== "boolean") {
      throw fail(`sections.${id} must be a boolean`, { [id]: shown });
    }
    sections[id] = shown;
  }
  if (!Object.values(sections).includes(true)) {
    throw fail("sections: at least one section must be on", { sections });
  }
  return Object.freeze(sections);
}

/**
 * Each section's name in a language a host shows, by its id, for a side menu
 * of its own beside a mounted UI: the message at `security.sections.<id>` in
 * `messages` (one locale's, as given under the `messages` option's
 * `[locale]`), formatted as the UI formats it, or the section's English
 * `label` where `messages` has none or the message does not fit (skipped
 * with one console warning, as the UI skips it). A mounted UI's
 * `sectionLabels()` and `onSectionLabels` give the names it shows, its
 * built-in, loaded and machine-translated text included.
 *
 * @param messages One locale's messages for the security UI. Default: none, the English.
 */
export function securitySectionLabels(messages?: {
  readonly [K in SecurityUiMessageKey]?: string;
}): Readonly<Record<SecurityUiSectionId, string>> {
  return sectionLabelsOf(
    "securitySectionLabels",
    SECURITY_SECTIONS,
    "security.sections",
    messages,
  );
}
