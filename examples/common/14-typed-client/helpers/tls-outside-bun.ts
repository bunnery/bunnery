/**
 * Built for the browser by `results-and-tls.ts` and run where there is no
 * `Bun` global: it reports each `tls` the client refuses in `out`.
 */
import { createClient } from "@bunnery/client";

/** Where the host reads the result. */
declare const out: { runtime?: string; refusals?: string[] };

out.runtime = typeof (globalThis as { Bun?: unknown }).Bun;
out.refusals = [];
const identity = { cert: "client-certificate-pem", key: "client-key-pem" };
for (const config of [
  { tls: identity },
  { routes: { "GET /status": { tls: identity } } },
]) {
  try {
    createClient<{ "GET /status": { responses: { 200: unknown } } }>({
      baseUrl: "https://partner.example",
      ...config,
    });
    out.refusals.push("accepted");
  } catch (error) {
    out.refusals.push(`${(error as Error).name}: ${(error as Error).message}`);
  }
}
