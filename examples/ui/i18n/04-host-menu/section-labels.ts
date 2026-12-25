/**
 * A host's own side menu in its readers' language, without mounting a UI:
 * `jobsSectionLabels`, `securitySectionLabels` and `docsSectionLabels`
 * name each UI's sections from one locale's messages, the same words the
 * UI's own nav shows. No browser, no server.
 *
 * ```bash
 * bun 04-host-menu/section-labels.ts
 * ```
 *
 * - **One locale's messages in, every section's name out**, by its id:
 *   pass what you give the UI under `messages[locale]`; a section without a
 *   message keeps its English.
 * - **Formatted as the UI formats it**: ICU MessageFormat, so `''` is one
 *   apostrophe, as in the UI.
 * - **With `jobsSectionsFor`**, the menu lists exactly the sections the UI's
 *   nav shows, named in the reader's language.
 * - **A message that does not fit** (it names an argument the English does
 *   not have) is skipped with one console warning, and the English shows,
 *   as the UI skips it.
 */
import {
  JOBS_SECTIONS,
  jobsSectionLabels,
  jobsSectionsFor,
} from "@bunnery/ui/jobs/browser";
import { securitySectionLabels } from "@bunnery/ui/security/browser";
import { docsSectionLabels } from "@bunnery/ui/docs/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("a host's side menu in its readers' language");

/** The host's French for the jobs UI, as it passes it to the UI under `messages.fr`. */
const french = {
  "jobs.sections.overview": "Vue d''ensemble",
  "jobs.sections.queues": "Files d'attente",
  "jobs.sections.workers": "Travailleurs",
  "jobs.queues.title": "Files d'attente",
};

/* ------------------------------------------------------------------ */
step("the jobs UI's sections, named in French");

const labels = jobsSectionLabels(french);
show("labels", labels);
checkEqual(
  "every section, by id, in the UI's nav order",
  Object.keys(labels),
  JOBS_SECTIONS.map((section) => section.id),
);
checkEqual(
  "French where the host has a message, English where not, '' as one apostrophe",
  [labels.overview, labels.queues, labels.workers, labels.runners],
  ["Vue d'ensemble", "Files d'attente", "Travailleurs", "Runners"],
);
checkEqual(
  "without messages: the English",
  jobsSectionLabels().queues,
  "Queues",
);

/* ------------------------------------------------------------------ */
step("a menu of the sections the UI's nav shows, in French");

/** What the API's `GET <api>/meta` says: jobs mode, workers, no socket, no docs. */
const meta = {
  mode: "jobs",
  features: { workers: true, summonList: false, providers: false },
  websocket: null,
  docs: null,
};
const menu = jobsSectionsFor(meta, () => true).map((section) => ({
  href: `/admin/jobs${section.path}`,
  text: labels[section.id],
}));
show("menu", menu);
checkEqual("the menu's links and names", menu, [
  { href: "/admin/jobs/", text: "Vue d'ensemble" },
  { href: "/admin/jobs/queues", text: "Files d'attente" },
  { href: "/admin/jobs/workers", text: "Travailleurs" },
]);

/* ------------------------------------------------------------------ */
step("the security UI's and the docs viewer's");

const security = securitySectionLabels({
  "security.sections.bans": "Bannissements",
});
checkEqual(
  "the security UI's bans in French, the rest English",
  [security.bans, security.analytics],
  ["Bannissements", "Analytics"],
);
checkEqual(
  "the docs viewer's two sections",
  docsSectionLabels({ "docs.sections.http": "API HTTP" }),
  { http: "API HTTP", ws: "WebSocket API" },
);

/* ------------------------------------------------------------------ */
step("a message that does not fit");

const warnings: string[] = [];
const warn = console.warn;
console.warn = (...args: unknown[]) => {
  warnings.push(args.map(String).join(" "));
};
let skipped: string;
try {
  skipped = jobsSectionLabels({
    "jobs.sections.queues": "{count} files",
  }).queues;
} finally {
  console.warn = warn;
}
show("warning", warnings[0]);
checkEqual("its English shows instead", skipped, "Queues");
check(
  "with one warning naming the key",
  warnings.length === 1 && warnings[0]!.includes("jobs.sections.queues"),
  warnings,
);

summary();
