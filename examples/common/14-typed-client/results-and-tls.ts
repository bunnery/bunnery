/**
 * The typed client's results past the happy path, per-media-type checks with
 * arktype, and `tls` at each level.
 *
 * ```bash
 * bun 14-typed-client/results-and-tls.ts
 * ```
 *
 * - **An error result's headers** are typed from the route's
 *   `responseHeaders` for that status (`retry-after` on a 429), as a
 *   success's are.
 * - **A status the route does not declare** throws `UnexpectedStatusError`
 *   by default; with `undeclaredStatus: "result"` it is a result,
 *   `{ ok: false, status, error, headers, response }`. The client knows a
 *   route's statuses at run time from its `manifest` (which the generator
 *   writes); a route with no entry there has every status returned as
 *   declared.
 * - **`accept` on a route without `responseMedia`** takes any media type and
 *   narrows nothing: the body stays `unknown` in the types, read by the
 *   `Content-Type` that arrives.
 * - **`responseMedia` checks with arktype** (`schemasFromArktype`): each body
 *   against the schema of its `Content-Type`; `null` says that media type
 *   has no body, and a media type the entry does not list is not checked.
 * - **`tls`** at the client, a route and a call: the last level that sets it
 *   wins whole, and a custom `fetch` receives it as `{ tls }`. Where there is
 *   no `Bun` global (a browser), `createClient()` refuses it with a
 *   `ClientError`: shown on the browser build of the client, run in a
 *   `node:vm` context that has no `Bun`.
 */
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { BunRouter, noopLogger } from "@bunnery/common";
import { createClient, UnexpectedStatusError } from "@bunnery/client";
import type { ClientFetchInit } from "@bunnery/client";
import { schemasFromArktype } from "@bunnery/client/arktype";
import { type } from "arktype";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Typed client: error results, media types and tls");

const app = new BunRouter({ logger: noopLogger });
app.get("/limited", (_req, res) => {
  res.status(429).set("retry-after", "30").json({ title: "slow down" });
});
app.get("/teapot", (_req, res) => {
  res.status(418).set("x-brew", "earl grey").json({ title: "a teapot" });
});
app.get("/page", (_req, res) => {
  res.type("text/html").send("<h1>Hello</h1>");
});
/** What /report answers as next: its media type and body. */
let report: { type: string; body: string } = {
  type: "application/json",
  body: '{"id":"r1","total":3}',
};
app.get("/report", (_req, res) => {
  res.type(report.type).send(report.body);
});

interface Routes {
  "GET /limited": {
    responses: { 200: { ok: boolean }; 429: { title: string } };
    responseHeaders: { 429: { "retry-after": string } };
  };
  "GET /teapot": { responses: { 200: { ok: boolean } } };
  "GET /page": { responses: { 200: unknown } };
  "GET /report": {
    responses: { 200: { id: string; total: number } | string | undefined };
    responseMedia: {
      200: {
        "application/json": { id: string; total: number };
        "text/csv": string;
        "text/plain": undefined;
      };
    };
  };
}

const schemas = schemasFromArktype<Routes>({
  "GET /report": {
    responseMedia: {
      200: {
        "application/json": type({ id: "string", total: "number" }),
        "text/csv": type("string"),
        // That media type has no body.
        "text/plain": null,
      },
    },
  },
});

const api = createClient<Routes>({
  baseUrl: "http://localhost",
  fetch: (request) => app.fetch(request),
  schemas: () => Promise.resolve({ schemas }),
  validate: { response: true, onFailure: { response: "throw" } },
  // The statuses each route declares, for undeclaredStatus at run time: the
  // generator writes this beside its map; a hand-written map writes it too.
  manifest: { "GET /teapot": { statuses: [200] } },
});

/* ------------------------------------------------------------------ */
step("an error result's declared header");
const limited = await api.get("/limited");
if (!limited.ok && limited.status === 429) {
  // Typed `string`: the 429 declares it.
  const wait: string = limited.headers["retry-after"];
  show("429", { error: limited.error, "retry-after": wait });
  checkEqual(
    "the 429's body and its retry-after",
    [limited.error.title, wait],
    ["slow down", "30"],
  );
} else {
  check("the 429 arrived", false, limited);
}

/* ------------------------------------------------------------------ */
step("a status the route does not declare");
await checkRejects(
  "by default: UnexpectedStatusError",
  () => api.get("/teapot"),
  {
    name: "UnexpectedStatusError",
  },
);
const teapot = await api.get("/teapot", { undeclaredStatus: "result" });
show("with undeclaredStatus: result", {
  ok: teapot.ok,
  status: teapot.status,
  headers: teapot.ok ? undefined : teapot.headers["x-brew"],
});
checkEqual(
  "a result: its status, body, headers and response",
  [
    teapot.ok,
    teapot.status,
    teapot.ok ? undefined : teapot.error,
    teapot.headers["x-brew"],
    teapot.response instanceof Response,
  ],
  [false, 418, { title: "a teapot" }, "earl grey", true],
);
check(
  "UnexpectedStatusError is the class thrown",
  (await api.get("/teapot").catch((error: unknown) => error)) instanceof
    UnexpectedStatusError,
);

/* ------------------------------------------------------------------ */
step("accept on a route without responseMedia: any type, no narrowing");
const page = await api.get("/page", { accept: "text/html" });
if (page.ok) {
  // @ts-expect-error the body is `unknown`: accept narrowed nothing.
  const narrowed: string = page.data;
  show("its body", narrowed);
}
checkEqual(
  "read as the text that arrived",
  page.ok ? page.data : undefined,
  "<h1>Hello</h1>",
);

/* ------------------------------------------------------------------ */
step("responseMedia checked with arktype, by the arriving Content-Type");
const json = await api.get("/report", { accept: "application/json" });
checkEqual("JSON that matches: data", json.ok ? json.data : undefined, {
  id: "r1",
  total: 3,
});
report = { type: "application/json", body: '{"id":"r1","total":"3"}' };
await checkRejects(
  "JSON that drifted (total is text): ValidationError",
  () => api.get("/report", { accept: "application/json" }),
  { name: "ValidationError" },
);
report = { type: "text/csv", body: "id,total\nr1,3" };
const csv = await api.get("/report", { accept: "text/csv" });
checkEqual("CSV: a string", csv.ok ? csv.data : undefined, "id,total\nr1,3");
report = { type: "text/plain", body: "" };
const empty = await api.get("/report");
checkEqual("text/plain with no body: passes", empty.ok, true);
report = { type: "text/plain", body: "unexpected" };
await checkRejects(
  "text/plain with a body, where null says none: ValidationError",
  () => api.get("/report"),
  { name: "ValidationError" },
);
report = { type: "application/pdf", body: "%PDF-1.7" };
const pdf = await api.get("/report");
checkEqual(
  "application/pdf, not listed: not checked, a Blob",
  [pdf.ok, pdf.ok && pdf.data instanceof Blob],
  [true, true],
);

/* ------------------------------------------------------------------ */
step("tls at the client, a route and a call");
/** The certificate each call's fetch was given (`none` without `tls`). */
const given: string[] = [];
const identity = (name: string) => ({
  cert: `${name}-certificate-pem`,
  key: `${name}-key-pem`,
});
const partner = createClient<{
  "GET /status": { responses: { 200: unknown } };
  "POST /payouts": { responses: { 200: unknown } };
}>({
  baseUrl: "https://partner.example",
  tls: identity("client"),
  routes: { "POST /payouts": { tls: identity("payouts") } },
  // A custom fetch gets the options as its second argument: hand them on.
  fetch: (_request, init?: ClientFetchInit) => {
    const cert = init?.tls?.cert;
    given.push(typeof cert === "string" ? cert : "none");
    return Promise.resolve(Response.json({ ok: true }));
  },
});
await partner.get("/status");
await partner.post("/payouts");
await partner.get("/status", { tls: identity("status") });
checkEqual(
  "the client's, the route's, then the call's (each replaces the one before)",
  given,
  [
    "client-certificate-pem",
    "payouts-certificate-pem",
    "status-certificate-pem",
  ],
);

/* ------------------------------------------------------------------ */
step("where there is no Bun: refused with a ClientError");
const entry = join(import.meta.dir, "helpers", "tls-outside-bun.ts");
const built = await Bun.build({
  entrypoints: [entry],
  target: "browser",
  format: "iife",
});
check("the browser build", built.success, built.logs);
const code = await built.outputs[0].text();
/** What the build reports: its runtime and each refusal. */
const out: { runtime?: string; refusals?: string[] } = {};
// A context with no Bun global, as a browser is.
runInNewContext(code, { out, URL, Headers, Request, Response, console });
show("in the vm context", out);
checkEqual("no Bun there", out.runtime, "undefined");
checkEqual("the client's tls, and a route's, refused", out.refusals, [
  "ClientError: createClient(): tls is a Bun option, and this runtime is not Bun",
  "ClientError: GET /status: tls is a Bun option, and this runtime is not Bun",
]);

summary();
