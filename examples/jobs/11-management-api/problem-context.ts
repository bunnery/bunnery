/**
 * A problem worded in another language: from its `code` and `context`, not
 * from the English `detail`.
 *
 * ```bash
 * bun 11-management-api/problem-context.ts
 * ```
 *
 * Every 4xx problem the management API answers whose `detail` names a value
 * (the queue, the job, the route) carries that value in `context` too,
 * under a stable key per code (the README's "What a problem's context
 * holds"). So a client in French writes its own sentence from `code` and
 * `context`, and keeps the English `detail` only for a code its catalogue
 * does not have.
 */
import type { ProblemDto } from "@bunnery/jobs/api/contract";
import { BunHttpAdapter } from "@bunnery/common";
import { createI18n, defineMessages } from "@bunnery/i18n";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("The management API: a problem worded from its code and context");

const jobs = new BunJobs({
  namespace: exampleNamespace("problem-context"),
  driver: exampleDriver(),
});
jobs.define("send-email", async () => {});
await jobs
  .queue("mail")
  .add("send-email", { to: "ada@example.com" }, { jobId: "welcome-ada" });

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: () => true,
});
const app = new BunHttpAdapter();
app.use(api.basePath, api.router);

/** The answer to one call, as the problem it is. */
async function problemOf(
  path: string,
  init?: RequestInit,
): Promise<ProblemDto> {
  const response = await app.fetch(`/admin/jobs${path}`, init);
  // Every error is application/problem+json in this one shape.
  return (await response.json()) as ProblemDto;
}

/* ------------------------------------------------------------------ */
step("What a problem carries");

const missing = await problemOf("/queues/mail/jobs/welcome-bo");
show("code", missing.code);
show("detail", missing.detail);
show("context", missing.context);
checkEqual("a missing job names its queue and id in context", missing.context, {
  queue: "mail",
  id: "welcome-bo",
});

const route = await problemOf("/queues/mail/nowhere", { method: "POST" });
checkEqual("an unknown route names its method and path", route.context, {
  method: "POST",
  path: "/admin/jobs/queues/mail/nowhere",
});

const json = { "content-type": "application/json" };
const active = await problemOf("/queues/mail/jobs/welcome-ada/retry", {
  method: "POST",
  headers: json,
  body: "{}",
});
show("a retry of a waiting job", { code: active.code, detail: active.detail });
checkEqual("a refused retry names the job's state", active.context, {
  state: "waiting",
});

/* ------------------------------------------------------------------ */
step("Worded in French from the code and context");

// The client's own words, one per code, with the context's keys as arguments.
const PROBLEMS = defineMessages("problems", {
  JOB_NOT_FOUND: 'No job "{id}" in queue "{queue}"',
  ROUTE_NOT_FOUND: "Nothing answers {method} {path}",
  JOB_STATE_CONFLICT: "Not possible while the job is {state}",
});
const i18n = createI18n({
  catalogues: [PROBLEMS],
  messages: {
    fr: {
      "problems.JOB_NOT_FOUND":
        "Aucune tâche « {id} » dans la file « {queue} »",
      "problems.ROUTE_NOT_FOUND": "Rien ne répond à {method} {path}",
      "problems.JOB_STATE_CONFLICT": "Impossible tant que la tâche est {state}",
    },
  },
});

/** A context's flat values, as message arguments. */
function argumentsOf(problem: ProblemDto): Record<string, string | number> {
  const args: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(problem.context ?? {})) {
    if (typeof value === "string" || typeof value === "number")
      args[key] = value;
  }
  return args;
}

/** The problem in `locale`: the catalogue's words for its code, else the API's English. */
function word(problem: ProblemDto, locale: string): string {
  return Object.hasOwn(PROBLEMS.messages, problem.code)
    ? i18n.forLocale(locale).t(`problems.${problem.code}`, argumentsOf(problem))
    : (problem.detail ?? problem.title);
}

for (const problem of [missing, route, active]) {
  show(problem.code, word(problem, "fr"));
}
checkEqual(
  "the French sentence carries the values",
  word(missing, "fr"),
  "Aucune tâche « welcome-bo » dans la file « mail »",
);

// A code the catalogue does not have falls back to the API's English
// detail: here a change sent without a JSON content type.
const plain = await problemOf("/queues/mail/jobs/welcome-ada/retry", {
  method: "POST",
});
show(plain.code, word(plain, "fr"));
checkEqual(
  "an unknown code keeps the English detail",
  word(plain, "fr"),
  plain.detail,
);

await jobs.close();
summary();
