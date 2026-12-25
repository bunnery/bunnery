/**
 * How the security UI words a problem (`app/kit/problems.ts`): its catalogue
 * of codes (`problems.ts`, looked up by key, never bundled), and an
 * `HTTP_<status>` the API did not explain worded as `HTTP`.
 */
import type { DescribeProblem } from "../kit/components/apiProblem";
import type { ProblemWords } from "../kit/problems";
import { useDescribeProblems } from "../kit/problems";

// No details of its own: the API's details name their values only in the
// English sentence (bunnery/bunnery#1294).
/** See the module's description. */
export const SECURITY_PROBLEM_WORDS: ProblemWords = {
  namespace: "security.problems",
  alias: (problem) => (problem.code.startsWith("HTTP_") ? "HTTP" : undefined),
};

/** The security UI's `describe`, in the locale shown. */
export function useDescribeSecurityProblems(): DescribeProblem {
  return useDescribeProblems(SECURITY_PROBLEM_WORDS);
}
