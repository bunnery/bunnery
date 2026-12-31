import { createI18n, defineMessages } from "@bunnery/i18n";

// Your own sentence for each code, with the
// problem's context values as its arguments.
export const PROBLEMS = defineMessages("problems", {
  JOB_NOT_FOUND: 'No job "{id}" in queue "{queue}"',
  ROUTE_NOT_FOUND: "Nothing answers {method} {path}",
  JOB_STATE_CONFLICT: "Not while the job is {state}",
});

// The French, from a file a translator keeps.
const fr = await Bun.file("fr.json").text();

export const i18n = createI18n({
  catalogues: [PROBLEMS],
  messages: { fr },
});
