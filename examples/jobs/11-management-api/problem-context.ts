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

/** The members of a problem this file reads. */
interface Problem {
  /** What went wrong, for code to act on. */
  readonly code: string;
  /** The short English summary. */
  readonly title: string;
  /** The English sentence, with the values in it. */
  readonly detail?: string;
  /** The values the detail names: its flat ones. */
  readonly context?: Readonly<Record<string, string | number | boolean>>;
}

/** A flat context value, or `undefined` for anything else. */
function readValue(value: unknown): string | number | boolean | undefined {
  return typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
    ? value
    : undefined;
}

/** A parsed body read as a problem, member by member; `undefined` for anything else. */
function readProblem(body: unknown): Problem | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  if (!("code" in body && "title" in body)) return undefined;
  const { code, title } = body;
  if (typeof code !== "string" || typeof title !== "string") return undefined;
  const detail =
    "detail" in body && typeof body.detail === "string"
      ? body.detail
      : undefined;
  const given = "context" in body ? body.context : undefined;
  if (typeof given !== "object" || given === null) {
    return { code, title, detail };
  }
  const context: Record<string, string | number | boolean> = {};
  for (const name of Object.keys(given)) {
    const value = readValue(Reflect.get(given, name));
    if (value !== undefined) context[name] = value;
  }
  return { code, title, detail, context };
}

/** The answer to one call, as the problem it is; throws when it is not one. */
async function problemOf(path: string, init?: RequestInit): Promise<Problem> {
  const response = await app.fetch(`/admin/jobs${path}`, init);
  // Every error is application/problem+json in this one shape.
  const problem = readProblem(await response.json());
  if (problem === undefined) {
    throw new Error(`${path}: a ${response.status} answer is not a problem`);
  }
  return problem;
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
function argumentsOf(problem: Problem): Record<string, string | number> {
  const args: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(problem.context ?? {})) {
    if (typeof value === "string" || typeof value === "number")
      args[key] = value;
  }
  return args;
}

/** The problem in `locale`: the catalogue's words for its code, else the API's English. */
function word(problem: Problem, locale: string): string {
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
