import type { ProblemDto } from "@bunnery/security/control/contract";
import { SECURITY_API_ERROR_CODES } from "@bunnery/security/control/contract";

type Param = string | number | boolean;

// What each kind of thing is called in French.
const KINDS: Record<string, string> = {
  service: "Le service",
  group: "Le groupe",
  ban: "Le bannissement",
};

function readParam(value: unknown): Param | undefined {
  return typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
    ? value
    : undefined;
}

// A parsed answer read as a problem, member by member, keeping what
// inFrench() uses: undefined for anything that is not a problem.
export function readProblem(body: unknown): ProblemDto | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  if (!("code" in body && "title" in body && "status" in body))
    return undefined;
  const code = SECURITY_API_ERROR_CODES.find((known) => known === body.code);
  const { title, status } = body;
  if (code === undefined || typeof title !== "string") return undefined;
  if (typeof status !== "number") return undefined;
  const type = "type" in body && typeof body.type === "string" ? body.type : "";
  const problem: ProblemDto = { type, title, status, code };
  const detail = "detail" in body ? body.detail : undefined;
  const given = "params" in body ? body.params : undefined;
  if (typeof given !== "object" || given === null) {
    return typeof detail === "string" ? { ...problem, detail } : problem;
  }
  const params: Record<string, Param> = {};
  for (const name of Object.keys(given)) {
    const value = readParam(Reflect.get(given, name));
    if (value !== undefined) params[name] = value;
  }
  return typeof detail === "string"
    ? { ...problem, detail, params }
    : { ...problem, params };
}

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
