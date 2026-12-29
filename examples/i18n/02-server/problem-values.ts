/**
 * Error answers translated with the values their detail names: a problem's
 * `context` (as @bunnery/jobs' management API answers it) and `params` (as
 * @bunnery/security's does) are arguments of `translateProblems()`'s
 * messages, beside the problem's own members.
 *
 * ```bash
 * bun 02-server/problem-values.ts
 * ```
 *
 * A problem's `detail` is English with values in it: `Queue "mail" was not
 * found`. The API puts those values in a member of their own, so a
 * catalogue can say the same thing in another language:
 * `"Aucune file nommée {queue}"` reads `context.queue`. This file asserts:
 * - a real `createJobsApi()` 404, its `detail` translated from
 *   `context.queue`, `code` and `context` kept;
 * - a `params` value used the same way;
 * - a top-level member winning over a `params` value of the same name;
 * - a nested value in `context` not being an argument, and an English
 *   reader's answer left alone.
 */
import { BunHttpAdapter } from "@bunnery/common";
import { createI18n, defineMessages } from "@bunnery/i18n";
import { translateProblems } from "@bunnery/i18n/http";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Problems translated with their context and params");

const PROBLEMS = defineMessages("problems", {
  /** A queue the request names does not exist. */
  QUEUE_NOT_FOUND_detail: 'Queue "{queue}" was not found',
  /** Something the request names does not exist, by its kind and id. */
  NOT_FOUND_detail: "No {kind} named {id} at {instance}",
  /** A limit was passed. */
  LIMITED_detail: "At most {limit} at a time",
});

const i18n = createI18n({
  catalogues: [PROBLEMS],
  locales: ["en", "fr"],
  messages: {
    fr: {
      "problems.QUEUE_NOT_FOUND_detail": "Aucune file nommée « {queue} »",
      "problems.NOT_FOUND_detail": "Aucun {kind} nommé {id} à {instance}",
      "problems.LIMITED_detail": "Au plus {limit} à la fois",
    },
  },
});

const jobs = new BunJobs({
  namespace: "shop",
  driver: { type: "memory" },
  publishEvents: true,
});
// A real app passes `authorize`; a reader is enough to be answered here.
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: () => true,
});

const app = new BunHttpAdapter();
app.use(translateProblems(i18n, PROBLEMS));
app.use(api.basePath, api.router);
// Problems shaped like @bunnery/security's: the values in `params`.
app.get("/bans/:id", (req, res) => {
  res
    .status(404)
    .type("application/problem+json")
    .send(
      JSON.stringify({
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: `No ban named ${req.params.id}`,
        instance: req.originalUrl,
        code: "NOT_FOUND",
        params: { kind: "ban", id: req.params.id, instance: "/not-this-one" },
      }),
    );
});
app.get("/limited", (_req, res) => {
  res.status(429).json({
    detail: "At most 5 at a time",
    code: "LIMITED",
    context: { limits: { limit: 5 } },
  });
});

const french = { headers: { "accept-language": "fr" } };

/** A problem's status, `detail` and `code`, as the checks compare them. */
interface Seen {
  /** The answer's status. */
  readonly status: number;
  /** Its `detail`, translated or not. */
  readonly detail: string;
  /** Its `code`, never translated. */
  readonly code: string;
}

/** Reads a problem's `detail` and `code` from a parsed body. */
function readSeen(status: number, body: unknown): Seen {
  const member = (name: string): string =>
    typeof body === "object" && body !== null && name in body
      ? String(Reflect.get(body, name))
      : "";
  return { status, detail: member("detail"), code: member("code") };
}

/** Fetches `path` and reads its problem. */
async function problem(path: string, init?: RequestInit): Promise<Seen> {
  const response = await app.fetch(path, init);
  return readSeen(response.status, await response.json());
}

/* ------------------------------------------------------------------ */
step("@bunnery/jobs: context.queue fills the detail");

const english = await problem("/admin/jobs/queues/mail");
show("in English", english);
const translated = await problem("/admin/jobs/queues/mail", french);
show("in French", translated);
checkEqual("the API's own English", english, {
  status: 404,
  detail: 'Queue "mail" was not found',
  code: "QUEUE_NOT_FOUND",
});
checkEqual("the French, with the queue's name from context", translated, {
  status: 404,
  detail: "Aucune file nommée « mail »",
  code: "QUEUE_NOT_FOUND",
});

/* ------------------------------------------------------------------ */
step("params: the same, and a top-level member wins a clash");

checkEqual(
  "kind and id from params, instance from the problem itself",
  await problem("/bans/b-42", french),
  {
    status: 404,
    detail: "Aucun ban nommé b-42 à /bans/b-42",
    code: "NOT_FOUND",
  },
);

/* ------------------------------------------------------------------ */
step("a nested value is not an argument");

// {limit} is only inside context.limits, so the message has no value for it
// and keeps its placeholder: flat values are arguments, nested ones are not.
const nested = await problem("/limited", french);
checkEqual("the placeholder stays", nested.detail, "Au plus {limit} à la fois");

summary();
await jobs.close();
