/**
 * How the jobs UI words a problem (`app/kit/problems.ts`): its catalogue of
 * codes (`problems.ts`, looked up by key, never bundled), the codes worded
 * under another's key, and the details it words itself from a problem's
 * `context`, whose English is here because a detail is the UI's own words
 * in English too.
 */
import type {
  ApiProblemLike,
  DescribeProblem,
} from "../kit/components/apiProblem";
import type { Translator } from "@bunnery/i18n/lib/core/formatter";
import type { ProblemWords } from "../kit/problems";
import { defineMessages } from "../kit/i18n/define";
import { useDescribeProblems } from "../kit/problems";

/** The details the jobs UI words from a problem's context, by code. */
export const JOBS_PROBLEM_DETAILS = defineMessages("jobs.problemDetails", {
  /** The detail of RUNNER_NOT_FOUND; `runner` is the runner's id. */
  RUNNER_NOT_FOUND: 'Runner "{runner}" was not found',
  /** The detail of PAYLOAD_TOO_LARGE; `limit` is the API's limit on a request body, in bytes. */
  PAYLOAD_TOO_LARGE:
    "The request body exceeds {limit, plural, one {# byte} other {# bytes}}",
});

// Only the codes whose problem carries its value in `context`; the rest keep
// the API's English detail until it does (bunnery/bunnery#1293).
/** The context value each detail of {@link JOBS_PROBLEM_DETAILS} needs. */
const DETAIL_VALUES: Readonly<Record<string, string>> = {
  RUNNER_NOT_FOUND: "runner",
  PAYLOAD_TOO_LARGE: "limit",
};

/** A problem's detail from its context, when the jobs UI words its code and the context has the value. */
function jobsDetail(
  problem: ApiProblemLike,
  translator: Translator,
): string | undefined {
  const name = DETAIL_VALUES[problem.code];
  const english = (
    JOBS_PROBLEM_DETAILS.messages as Readonly<Record<string, string>>
  )[problem.code];
  const value = name === undefined ? undefined : problem.context[name];
  if (
    english === undefined ||
    (typeof value !== "string" && typeof value !== "number")
  ) {
    return undefined;
  }
  return translator.text(
    `${JOBS_PROBLEM_DETAILS.namespace}.${problem.code}`,
    english,
    {
      [name]: value,
    },
  );
}

/** See the module's description. */
export const JOBS_PROBLEM_WORDS: ProblemWords = {
  namespace: "jobs.problems",
  // A library code the API answers as a 500 (`JOB_TIMEOUT`, `CHILD_EXIT`, …)
  // is worded as the API titles it, as `INTERNAL`.
  alias: (problem) =>
    problem.code.startsWith("HTTP_")
      ? "HTTP"
      : problem.status >= 500
        ? "INTERNAL"
        : undefined,
  detail: jobsDetail,
};

/** The jobs UI's `describe`, in the locale shown. */
export function useDescribeJobsProblems(): DescribeProblem {
  return useDescribeProblems(JOBS_PROBLEM_WORDS);
}
