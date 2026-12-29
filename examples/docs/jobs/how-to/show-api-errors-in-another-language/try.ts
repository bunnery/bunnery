import { z } from "zod";
import { i18n, PROBLEMS } from "./words";

const base = "http://localhost:3000/admin/jobs";
const ProblemSchema = z.object({
  code: z.string(),
  detail: z.string(),
  context: z.record(z.string(), z.json()).optional(),
});
type Problem = z.infer<typeof ProblemSchema>;

// The context's text and number values, as arguments.
function argumentsOf(problem: Problem) {
  const args: Record<string, string | number> = {};
  const context = problem.context ?? {};
  for (const [key, value] of Object.entries(context)) {
    if (typeof value === "string") args[key] = value;
    if (typeof value === "number") args[key] = value;
  }
  return args;
}

// Your words for a code you know, else the API's English.
function word(problem: Problem, locale: string) {
  if (!Object.hasOwn(PROBLEMS.messages, problem.code)) {
    return problem.detail;
  }
  const { t } = i18n.forLocale(locale);
  const key = `problems.${problem.code}`;
  return t(key, argumentsOf(problem));
}

async function show(path: string, init?: RequestInit) {
  const response = await fetch(`${base}${path}`, init);
  const body = await response.json();
  const problem = ProblemSchema.parse(body);
  const context = JSON.stringify(problem.context);
  console.log(`${problem.code} ${context}`);
  console.log(`  en: ${problem.detail}`);
  console.log(`  fr: ${word(problem, "fr")}`);
}

const json = { "content-type": "application/json" };
await show("/queues/mail/jobs/welcome-bo");
await show("/queues/mail/nowhere", { method: "POST" });
await show("/queues/mail/jobs/welcome-ada/retry", {
  method: "POST",
  headers: json,
  body: "{}",
});
// A code with no words of yours keeps the English.
await show("/queues/mail/jobs/welcome-ada/retry", {
  method: "POST",
});
