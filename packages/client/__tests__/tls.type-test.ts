/**
 * The `tls` option's types under Bun's: the client's own TLS options type is
 * what Bun's `fetch` takes, `withRoots()`'s list is a `ca`, Bun's global
 * `fetch` is still a custom `fetch` as it is, and a call and a route take
 * `tls` beside their other options. Each `@ts-expect-error` is a negative
 * control. The DOM half (no Bun types) is `browser/tls.dom.type-test.ts`.
 *
 * Checked by `bun run check`, not by `bun test`; nothing here runs.
 */
import { withRoots } from "@bunnery/common/mtls";
import type { ClientFetchInit, ClientTlsOptions } from "../lib/index";
import { createClient } from "../lib/index";

interface Routes {
  "GET /who": { responses: { 200: { cn: string } } };
}

declare const tls: ClientTlsOptions;
declare const init: ClientFetchInit;

// What the client hands on is what Bun's fetch takes.
export const bunTls: BunFetchRequestInitTLS = tls;
export const bunInit: BunFetchRequestInit = init;
void fetch("https://api.example", init);

// withRoots() returns a list a `ca` takes, beside PEM text and bytes.
export const roots: ClientTlsOptions = {
  ca: withRoots("-----BEGIN CERTIFICATE-----"),
  cert: new Uint8Array(0),
  key: "client-key-pem-placeholder",
  serverName: "api.internal",
  checkServerIdentity: (_hostname, cert) =>
    cert.fingerprint256 === "AA" ? undefined : new Error("unknown server"),
};

// Bun's global fetch is a custom fetch as it is; so is one taking the request alone.
const api = createClient<Routes>({ fetch, tls });
createClient<Routes>({ fetch: (request) => fetch(request) });
createClient<Routes>({ fetch: (request, given) => fetch(request, given) });
createClient<Routes>({ routes: { "GET /who": { tls } } });
void api.get("/who", { tls });

// @ts-expect-error -- a CA is PEM text or bytes, not a number
createClient<Routes>({ tls: { ca: 1 } });
// @ts-expect-error -- an unknown TLS option
createClient<Routes>({ tls: { certificate: "pem" } });
// @ts-expect-error -- checkServerIdentity cannot be async (Bun treats a Promise as a refusal)
createClient<Routes>({ tls: { checkServerIdentity: async () => undefined } });
// @ts-expect-error -- a call's tls is checked like the client's
void api.get("/who", { tls: { rejectUnauthorized: "no" } });
