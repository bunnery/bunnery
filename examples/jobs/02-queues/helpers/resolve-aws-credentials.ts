/**
 * A process of its own for `02-queues/aws-signing.ts`: the credential chain
 * reads the process's environment and caches what it found for the process,
 * so each source the tour shows gets a fresh process with its own
 * environment.
 *
 * It resolves credentials `CALLS` times (`CONCURRENT=1`: all at once), from
 * the source in `SOURCE` (JSON; absent, the default chain), and prints one
 * JSON line per call: the access key and expiry, or the error's kind and
 * message.
 *
 * Nothing reaches AWS. STS's address is fixed (`sts.<region>.amazonaws.com`),
 * so this process's `fetch` sends a call to an `amazonaws.com` host to the
 * tour's stand-in at `STAND_IN` instead, and refuses any other address that
 * is not on loopback.
 */
import type { AwsCredentialSource } from "@bunnery/jobs/provider/auth";
import { ProviderError } from "@bunnery/jobs/provider";
import { resolveAwsCredentials } from "@bunnery/jobs/provider/auth";
import process from "node:process";

const standIn = process.env.STAND_IN!;
const realFetch = globalThis.fetch;

/** Routes AWS's addresses to the stand-in, and lets only loopback through. */
async function routed(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const request =
    typeof input === "string" || input instanceof URL
      ? new Request(String(input), init)
      : new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname.endsWith(".amazonaws.com")) {
    return realFetch(
      new Request(`${standIn}/aws/${url.hostname}${url.pathname}`, request),
    );
  }
  if (url.hostname === "127.0.0.1") return realFetch(request);
  throw new Error(`this example reaches no network: ${url.host}`);
}
globalThis.fetch = Object.assign(routed, { preconnect: realFetch.preconnect });

const source =
  process.env.SOURCE === undefined
    ? undefined
    : (JSON.parse(process.env.SOURCE) as AwsCredentialSource);
const calls = Number(process.env.CALLS ?? 1);

/** One resolution, as a line the tour reads. */
const once = async (): Promise<Record<string, unknown>> => {
  try {
    const found = await resolveAwsCredentials(source);
    return {
      accessKeyId: found.accessKeyId,
      sessionToken: found.sessionToken,
      expiresAt: found.expiresAt,
    };
  } catch (error) {
    return error instanceof ProviderError
      ? { kind: error.kind, message: error.message }
      : { kind: "not-a-provider-error", message: String(error) };
  }
};

const results: Record<string, unknown>[] = [];
if (process.env.CONCURRENT === "1") {
  results.push(...(await Promise.all(Array.from({ length: calls }, once))));
} else {
  for (let call = 0; call < calls; call++) results.push(await once());
}
for (const result of results) console.log(JSON.stringify(result));
