import type { ProblemDto } from "@bunnery/security/control/contract";

// What each kind of thing is called in French.
const KINDS: Record<string, string> = {
  service: "Le service",
  group: "Le groupe",
  ban: "Le bannissement",
};

// The problem in French, from its code and params. The
// English detail is the fallback for a code with no sentence.
export function inFrench(problem: ProblemDto): string {
  const params = problem.params ?? {};
  const what = KINDS[String(params.kind)] ?? "L'élément";
  switch (problem.code) {
    case "not_found":
      return `${what} « ${params.id} » est introuvable.`;
    case "conflict":
      return params.revision === undefined
        ? `${what} « ${params.id} » existe déjà.`
        : `${what} « ${params.id} » a changé depuis la révision ${params.revision}.`;
    default:
      return problem.detail ?? problem.title;
  }
}
