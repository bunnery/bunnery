import type { JobsUiMessageKey } from "@bunnery/ui/jobs/browser";
import type { UiMessages } from "@bunnery/ui";

// Your own words, by language and key. A key you leave out falls back to
// the built-in text, so a partial translation still shows a whole page.
export const messages: UiMessages<JobsUiMessageKey> = {
  fr: {
    "jobs.queues.title": "Files d'attente",
    "jobs.queues.loadError": "Impossible de charger les files",
    "kit.error.retry": "Réessayer",
    // An API problem is worded by its code, under jobs.problems.
    "jobs.problems.QUEUE_NOT_FOUND": "File introuvable",
  },
  // English can be changed the same way.
  en: { "jobs.problems.QUEUE_NOT_FOUND": "No such queue" },
};
