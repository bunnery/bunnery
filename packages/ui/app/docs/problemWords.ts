/**
 * How the docs viewer words a problem (`app/kit/problems.ts`): its catalogue
 * of codes (`problems.ts`, looked up by key, never bundled), with every
 * `HTTP_<status>` worded as `HTTP`.
 */
import type { DescribeProblem } from "../kit/components/apiProblem";
import type { ProblemWords } from "../kit/problems";
import { useDescribeProblems } from "../kit/problems";

/** See the module's description. */
export const DOCS_PROBLEM_WORDS: ProblemWords = {
  namespace: "docs.problems",
  alias: (problem) => (problem.code.startsWith("HTTP_") ? "HTTP" : undefined),
};

/** The docs viewer's `describe`, in the locale shown. */
export function useDescribeDocsProblems(): DescribeProblem {
  return useDescribeProblems(DOCS_PROBLEM_WORDS);
}
