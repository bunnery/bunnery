/**
 * The management APIs' own OpenAPI documents, marked encrypted:
 * `createJobsApi({ encrypted })` and `createSecurityApi({ encrypted })`.
 *
 * ```bash
 * bun 09-api-documents/management-apis.ts
 * ```
 *
 * - An `encryptedRoute()` the app puts in front of an API
 *   (`app.use(api.basePath, encryptedRoute(…))` before
 *   `app.use(api.basePath, api.router)`) is not one of the API's routes, so
 *   the API's own document (`openapi()`, `GET /openapi.json`) cannot see it.
 *   A docs viewer reading that document (`docsUi()`, `docsRouter()`) would
 *   then send every try-it plain, and be refused `415`.
 * - `encrypted: true` marks every operation `x-bunnery-encryption`, the mark
 *   `encryptedRoute()` writes; `encrypted: { paths }` only those it names,
 *   relative to `basePath` and as the document writes them.
 * - It changes only the document: the decryption stays `encryptedRoute()`.
 * - A path or an operation the document does not have is refused when the
 *   API is made, since its requests would be documented as plain.
 */
import { generateKeyPairSync } from "node:crypto";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { createApp, decryptor, keys } from "../shared/app";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("The management APIs' own documents, marked encrypted");

const MARK = "x-bunnery-encryption";

/** An OpenAPI document's operations, read for the checks. */
type Paths = Record<string, Record<string, Record<string, unknown>>>;

/** The operations of `document`, `"get /queues"`, and those it marks. */
function operations(document: { paths?: unknown }): {
  all: string[];
  marked: string[];
} {
  const all: string[] = [];
  const marked: string[] = [];
  for (const [path, item] of Object.entries(document.paths as Paths))
    for (const [method, operation] of Object.entries(item)) {
      all.push(`${method} ${path}`);
      if (MARK in operation) marked.push(`${method} ${path}`);
    }
  return { all, marked };
}

const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const jobs = new BunJobs({ namespace: "example", driver: new MemoryDriver() });

/** A jobs API, without its live socket (not part of this example). */
const jobsApi = (encrypted?: true | { paths: string[] }) =>
  createJobsApi({
    jobs,
    basePath: "/admin/jobs-api",
    allowUnauthenticated: true,
    websocket: false,
    logger: () => {},
    ...(encrypted === undefined ? {} : { encrypted }),
  });

/* ------------------------------------------------------------------ */
step("The jobs API behind an app-level encryptedRoute(): no option, no marks");

for (const encrypted of [undefined, true] as const) {
  const api = jobsApi(encrypted);
  const app = createApp();
  app.use(api.basePath, encryptedRoute(decryptor));
  app.use(api.basePath, api.router);
  const secureFetch = encryptedFetch(encryptor, {
    fetch: (request) => app.fetch(request),
  });

  // The document is behind the same encryptedRoute(): read it encrypted,
  // as a docs viewer given the public key does.
  const answer = await secureFetch(
    "http://localhost/admin/jobs-api/openapi.json",
  );
  const { all, marked } = operations(
    (await answer.json()) as { paths?: unknown },
  );
  show(
    encrypted === undefined ? "without encrypted" : "with encrypted: true",
    `${marked.length} of ${all.length} operations marked`,
  );
  if (encrypted === undefined) {
    checkEqual(
      "without the option, nothing is marked: the control",
      marked,
      [],
    );
  } else {
    checkEqual("with encrypted: true, every operation is marked", marked, all);
    checkEqual(
      "the mark is what encryptedRoute() writes",
      (api.openapi().paths as Paths)["/queues"].get[MARK],
      { mediaType: "application/vnd.bunnery.encrypted" },
    );
  }
  checkEqual(
    "a plain read of the document is refused, as every plain request is",
    (await app.fetch("/admin/jobs-api/openapi.json")).status,
    415,
  );
}

/* ------------------------------------------------------------------ */
step("The security API, encrypted for its bans only: encrypted: { paths }");

const securityApi = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: () => ({ id: "alice", name: "Alice" }),
  owners: ["alice"],
  allowWithoutStepUp: true,
  signing: {
    keyId: "bundles",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "audit",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "example-ban-secret-not-for-production-0123" },
  logger: () => {},
  // Relative to basePath, as the document writes them.
  encrypted: { paths: ["/bans", "/bans/{id}"] },
});
const app = createApp();
// Only the bans go through encryptedRoute(): the document says the same.
app.use(`${securityApi.basePath}/bans`, encryptedRoute(decryptor));
app.use(securityApi.basePath, securityApi.router);

const { marked } = operations(securityApi.openapi());
show("operations marked", marked);
check(
  "every operation of /bans and /bans/{id} is marked, and nothing else",
  marked.length > 0 &&
    marked.every((operation) => / \/bans(?:\/\{id\})?$/.test(operation)),
  marked,
);
const csrf = { "x-bun-security-csrf": "1" };
checkEqual(
  "an unmarked operation is answered plain",
  (await app.fetch("/admin/security-api/meta", { headers: csrf })).status,
  200,
);
checkEqual(
  "a marked one sent plain is refused",
  (await app.fetch("/admin/security-api/bans", { headers: csrf })).status,
  415,
);
const secureFetch = encryptedFetch(encryptor, {
  fetch: (request) => app.fetch(request),
});
checkEqual(
  "and answered when encrypted",
  (
    await secureFetch("http://localhost/admin/security-api/bans", {
      headers: csrf,
    })
  ).status,
  200,
);

/* ------------------------------------------------------------------ */
step("Refused when the API is made: a path or operation the document lacks");

await checkRejects("an empty list", () => jobsApi({ paths: [] }), {
  name: "ConfigError",
  message: /encrypted\.paths must list the paths or operations to mark/,
});
await checkRejects(
  "a path it does not have",
  () => jobsApi({ paths: ["/nope"] }),
  {
    name: "ConfigError",
    message: /the API's document has no path "\/nope"/,
  },
);
await checkRejects(
  "a path written with basePath",
  () => jobsApi({ paths: ["/admin/jobs-api/queues"] }),
  {
    name: "ConfigError",
    message: /paths are relative to basePath: write "\/queues"/,
  },
);
await checkRejects(
  "an operation it does not have",
  () => jobsApi({ paths: ["DELETE /queues"] }),
  {
    name: "ConfigError",
    message: /has no DELETE operation at "\/queues"/,
  },
);

await jobs.close();
summary();
