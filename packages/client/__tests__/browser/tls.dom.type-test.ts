/**
 * The `tls` option's types under the DOM lib, no Bun types: the client's
 * TLS options type stands alone, and the browser's own `fetch` is still a
 * custom `fetch` as it is (the second argument the client may pass it is a
 * `RequestInit`). Checked by this directory's project (`bun run check`,
 * `scripts/typecheck.ts`).
 */
import type { ClientFetchInit, ClientTlsOptions } from "../../lib/index";
import { createClient } from "../../lib/index";

interface Routes {
  "GET /who": { responses: { 200: { cn: string } } };
}

createClient<Routes>({ fetch });
createClient<Routes>({ fetch: window.fetch.bind(window) });
createClient<Routes>({ fetch: (request) => fetch(request) });

declare const init: ClientFetchInit;
export const asInit: RequestInit = init;
export const options: ClientTlsOptions = {
  ca: ["-----BEGIN CERTIFICATE-----"],
  cert: new Uint8Array(0),
};
