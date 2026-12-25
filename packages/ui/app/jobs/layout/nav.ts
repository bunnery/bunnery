import type { JobsUiSections } from "../../../lib/jobs/browser/config.ts";
import type {
  JobsSection,
  JobsSectionId,
} from "../../../lib/jobs/browser/sections.ts";
import type { JobsApiAction } from "../api/contract";
import type { MetaDto } from "../api/types";
import {
  JOBS_SECTIONS,
  jobsSectionsFor,
} from "../../../lib/jobs/browser/sections.ts";

/** Stable ids of the nav entries: the sections' (`JOBS_SECTIONS`), and the API docs' two children. */
export type NavId = JobsSectionId | "docs-http" | "docs-ws";

/** One sidebar entry as {@link buildNav} decides it: where it goes, not yet named. */
export interface NavEntry {
  /** Stable id. */
  id: NavId;
  /** App path it links to. */
  to: string;
  /** Entries nested under this one (API docs → HTTP API, WebSocket API); absent for a leaf. */
  children?: NavEntry[];
}

/** One sidebar entry, named in the locale shown (`useNav`). */
export interface NavItem extends NavEntry {
  /** Visible label. */
  label: string;
  /** Entries nested under this one; absent for a leaf. */
  children?: NavItem[];
}

/** What {@link buildNav} decides from. */
export interface NavInputs {
  /** `GET /meta`. */
  meta: MetaDto;
  /** `JobsUiConfig.sections`. */
  sections: JobsUiSections;
  /** Whether the caller may perform an action (absent = no). */
  can: (action: JobsApiAction) => boolean;
}

/**
 * The entries the caller can use, in display order: `JOBS_SECTIONS` (the
 * browser contract's list, which a host's side menu reads too; embedding.md
 * §2), filtered by permission and by what the API serves with
 * `jobsSectionsFor`, which a host's menu calls too (#881). An entry is **absent**
 * (never disabled) when its section is switched off, the API's mode prunes
 * its routes, or the caller lacks the action it lists with:
 *
 * - Overview — `manage`, mode jobs/both, and `metrics.read` or `queues.list`.
 * - Queues — `manage`, mode jobs/both, `queues.list`.
 * - Workers — `manage`, mode jobs/both, a worker registry (`meta.features.workers`), `workers.list`.
 * - Summoning — `manage` and `summoning`, mode jobs/both, `GET /summon` served
 *   (`meta.features.summonList`: off in runner mode, absent on an older API),
 *   `queues.list` (the route's action; each row is then filtered by
 *   `queues.read` on its queue, server-side).
 * - Providers — `manage`, the provider routes served (`meta.features.providers`,
 *   off in runner mode), and the opt-in `providers.read`.
 * - Runners — `manage`, mode runner/both, `runners.list`.
 * - Events — `manage`, a socket (`meta.websocket`), `events.connect`.
 * - API docs — `docs`, docs routed (`meta.docs`, the runtime authority), `docs.read`.
 *   Nested under it: HTTP API always, WebSocket API when the API documents a
 *   socket (`meta.docs.asyncapi`).
 */
export function buildNav({ meta, sections, can }: NavInputs): NavEntry[] {
  // The rule is the browser contract's, so a host's menu is this nav.
  return jobsSectionsFor(meta, can, sections).map((section): NavEntry => {
    if (section.id !== "docs") return { id: section.id, to: section.path };
    const children: NavEntry[] = [{ id: "docs-http", to: "/docs/http" }];
    if (meta.docs?.asyncapi !== undefined) {
      children.push({ id: "docs-ws", to: "/docs/ws" });
    }
    return { id: "docs", to: section.path, children };
  });
}

/**
 * The sections the host switched off with `sections`, whatever the caller's
 * permissions and the API's features: their pages say the section is not
 * available here instead of not found. `manage: false` turns off every
 * section but the API docs; `docs` is both a part and a section.
 */
export function switchedOff(sections: JobsUiSections): JobsSection[] {
  const manage = sections.manage;
  return JOBS_SECTIONS.filter((section) => {
    if (section.id === "docs") return !sections.docs;
    return !manage || sections[section.id] === false;
  });
}
