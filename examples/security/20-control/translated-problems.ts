/**
 * Problems a client words in its own language: the control plane's answers
 * carry the values their English `detail` names in `params`, under stable
 * names, so a client in French (or any language) writes its own sentence
 * from `code` and `params` instead of showing the API's English. Run
 * through the adapter's `fetch()`, with no socket.
 *
 * ```bash
 * bun 20-control/translated-problems.ts
 * ```
 *
 * - **`not_found`** names what was missing: `params.kind` (`service`,
 *   `group`, `ban`, …) and its `id`. The detail is unchanged:
 *   `service "billing" was not found`.
 * - **`conflict`** names what was raced: `kind`, `id`, and the `revision`
 *   the request was based on when it gave one.
 * - **Other problems** carry the values their detail names too (a `csrf`
 *   refusal names the header it needs); **a detail that names no value**
 *   (a fixed sentence) has no `params`: the client words it from `code`
 *   alone, or shows the detail.
 * - **`detail` stays English** for logs and for clients that show it.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import type { ProblemDto } from "@bunnery/security/control/contract";
import { SECURITY_API_ERROR_CODES } from "@bunnery/security/control/contract";
import { memoryStore } from "@bunnery/security/store";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("problems worded from code and params");

const api = createSecurityApi({
  store: memoryStore(),
  // The host's sign-in: here the operator's id in a header.
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id, name: id };
  },
  owners: ["alice"],
  allowWithoutStepUp: true,
  signing: {
    keyId: "sk_example",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { apiKeys: false, users: false },
  basePath: "/security-api",
  logger: () => {},
});
const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);

type Param = string | number | boolean;

/** A flat param value, or `undefined` for anything else. */
function readParam(value: unknown): Param | undefined {
  return typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
    ? value
    : undefined;
}

/**
 * A parsed answer read as a problem, member by member, so the checks below
 * work only with values it has checked: `undefined` for anything else.
 */
function readProblem(body: unknown): ProblemDto | undefined {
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

/** A refusal's problem; throws when the body is not one. */
async function problemIn(response: Response): Promise<ProblemDto> {
  const problem = readProblem(await response.json());
  if (problem === undefined) {
    throw new Error(`a ${response.status} answer is not a problem`);
  }
  return problem;
}

/** Sends a request to the API as alice. */
function send(method: string, path: string, body?: object): Promise<Response> {
  return app.fetch(`${api.basePath}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": "alice",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Asks the API as alice for something it refuses: the status and problem. */
async function ask(
  method: string,
  path: string,
  body?: object,
): Promise<{ status: number; problem: ProblemDto }> {
  const response = await send(method, path, body);
  return { status: response.status, problem: await problemIn(response) };
}

/** What each kind is called in French, with its article. */
const KINDS_FR: Readonly<Record<string, string>> = {
  service: "Le service",
  group: "Le groupe",
  ban: "Le bannissement",
};

/**
 * The client's own wording, in French: by `code`, with the values from
 * `params`; the English `detail` only when it has no sentence for the code.
 */
function inFrench(problem: ProblemDto): string {
  const params = problem.params ?? {};
  const kind = KINDS_FR[String(params.kind)] ?? "L'élément";
  switch (problem.code) {
    case "not_found":
      return `${kind} « ${params.id} » est introuvable.`;
    case "conflict":
      return params.revision === undefined
        ? `${kind} « ${params.id} » existe déjà.`
        : `${kind} « ${params.id} » a changé depuis la révision ${params.revision}.`;
    default:
      return problem.detail ?? problem.title;
  }
}

step("a service that does not exist: not_found, with kind and id");
const missing = await ask("GET", "/services/billing");
show("the answer", missing.problem);
checkEqual("404", missing.status, 404);
checkEqual(
  "the English detail is unchanged",
  missing.problem.detail,
  'service "billing" was not found',
);
checkEqual("params name what was missing", missing.problem.params, {
  kind: "service",
  id: "billing",
});
checkEqual(
  "worded in French from code and params",
  inFrench(missing.problem),
  "Le service « billing » est introuvable.",
);

step("a group created twice: conflict, with kind and id");
const created = await send("POST", "/groups", { id: "edge", name: "Edge" });
checkEqual("the first is created", created.status, 201);
const again = await ask("POST", "/groups", { id: "edge", name: "Edge" });
show("the answer", again.problem);
checkEqual("409", again.status, 409);
checkEqual("params name what was raced", again.problem.params, {
  kind: "group",
  id: "edge",
});
checkEqual(
  "worded in French",
  inFrench(again.problem),
  "Le groupe « edge » existe déjà.",
);

step("an update based on an old revision: conflict, with the revision");
const stale = await ask("PUT", "/groups/edge", {
  name: "Edge servers",
  revision: 7,
});
show("the answer", stale.problem);
checkEqual("409", stale.status, 409);
checkEqual("params carry the revision asked for", stale.problem.params, {
  kind: "group",
  id: "edge",
  revision: 7,
});
checkEqual(
  "worded in French",
  inFrench(stale.problem),
  "Le groupe « edge » a changé depuis la révision 7.",
);

step("a value the request lacked: the CSRF header, named in params");
const unsigned = await app.fetch(`${api.basePath}/groups`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-op": "alice" },
  body: JSON.stringify({ id: "core", name: "Core" }),
});
const csrf = await problemIn(unsigned);
show("the answer", csrf);
checkEqual("403", unsigned.status, 403);
checkEqual("params name the header it needs", csrf.params, {
  header: "x-bun-security-csrf",
});

step("a detail that names no value: no params");
const anonymous = await app.fetch(`${api.basePath}/services`);
const signIn = await problemIn(anonymous);
show("the answer", signIn);
checkEqual("401", anonymous.status, 401);
check("no params", signIn.params === undefined, signIn);
checkEqual(
  "the client words it from code alone, or shows the detail",
  inFrench(signIn),
  "sign in to use the security management API",
);

summary();
