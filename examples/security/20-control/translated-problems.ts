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

/** Asks the API as alice; the problem body when it refuses. */
async function ask(
  method: string,
  path: string,
  body?: object,
): Promise<{ status: number; problem: ProblemDto }> {
  const response = await app.fetch(`${api.basePath}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": "alice",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const problem = (await response.json()) as ProblemDto;
  return { status: response.status, problem };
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
const created = await ask("POST", "/groups", { id: "edge", name: "Edge" });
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
const csrf = (await unsigned.json()) as ProblemDto;
show("the answer", csrf);
checkEqual("403", unsigned.status, 403);
checkEqual("params name the header it needs", csrf.params, {
  header: "x-bun-security-csrf",
});

step("a detail that names no value: no params");
const anonymous = await app.fetch(`${api.basePath}/services`);
const signIn = (await anonymous.json()) as ProblemDto;
show("the answer", signIn);
checkEqual("401", anonymous.status, 401);
check("no params", signIn.params === undefined, signIn);
checkEqual(
  "the client words it from code alone, or shows the detail",
  inFrench(signIn),
  "sign in to use the security management API",
);

summary();
