import type { JobsSectionsMeta } from "@bunnery/ui/jobs/browser";
import { jobsSectionLabels, jobsSectionsFor } from "@bunnery/ui/jobs/browser";
import { z } from "zod";

/** Your words for the dashboard's sections, per language. */
export const messages = {
  fr: {
    "jobs.sections.overview": "Vue d''ensemble",
    "jobs.sections.queues": "Files d'attente",
    "jobs.sections.workers": "Travailleurs",
    "jobs.sections.summoning": "Démarrage à la demande",
    "jobs.sections.runners": "Tâches planifiées",
    "jobs.sections.events": "Événements",
    "jobs.sections.docs": "Documentation",
  },
};

const Meta = z.object({
  mode: z.string(),
  features: z.object({
    workers: z.boolean(),
    summonList: z.boolean().optional(),
    providers: z.boolean(),
  }),
  websocket: z.object({}).loose().nullable().optional(),
  docs: z.object({}).loose().nullable().optional(),
});
const Permissions = z.object({
  actions: z.record(z.string(), z.boolean()),
});

/** What the API serves, and what this person may use. */
export async function readSections(apiBase: string, init?: RequestInit) {
  const [meta, permissions] = await Promise.all([
    fetch(`${apiBase}/meta`, init).then((res) => res.json()),
    fetch(`${apiBase}/meta/permissions`, init).then((res) => res.json()),
  ]);
  const { actions } = Permissions.parse(permissions);
  const served: JobsSectionsMeta = Meta.parse(meta);
  return jobsSectionsFor(served, (action) => actions[action] === true);
}

type Sections = Awaited<ReturnType<typeof readSections>>;
type Names = ReturnType<typeof jobsSectionLabels>;

/** Your menu's links: the dashboard's sections, in its words. */
export function menuLinks(sections: Sections, names: Names, base: string) {
  return sections.map((section) => ({
    href: `${base}${section.path}`,
    text: names[section.id],
  }));
}

export { jobsSectionLabels };
