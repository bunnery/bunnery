/**
 * The runtime adapters inside a Node.js process, for `adapters.node.test.ts`:
 * bundled with `target: "node"` and run under `node`, it reads one request per
 * line on stdin (`{ id, adapter, request }`, the body in base64), hands it to
 * the adapter the way that platform would, and writes the answer back on
 * stdout (`{ id, response }` or `{ id, error }`).
 *
 * The platform side (building the Lambda event, the Azure request) uses
 * Node's own `Buffer`, as those hosts do; only the adapters are under test.
 */
import { Buffer } from "node:buffer";
import process from "node:process";
import { createInterface } from "node:readline";
import { createAzureHandler } from "../../../../lib/remote/adapters/azure";
import { createHttpHandler } from "../../../../lib/remote/adapters/http";
import { createLambdaHandler } from "../../../../lib/remote/adapters/lambda";

/** The secret both sides hold: `SECRET` of the remote test helpers. */
const secret = process.argv[2] ?? "";
const handlers = { echo: (job: { data: unknown }) => job.data };

const lambda = createLambdaHandler({
  secret,
  maxBatch: 4,
  maxDurationMs: 3_600_000,
  maxBodyBytes: 50_000_000,
  handlers,
});
const azure = createAzureHandler({
  secret,
  maxBatch: 4,
  maxDurationMs: 600_000,
  handlers,
});
const http = createHttpHandler({ secret, maxBatch: 4, handlers });

/** A request as the test sends it. */
interface Sent {
  readonly url: string;
  readonly method: string;
  readonly headers: [string, string][];
  readonly body: string | null;
}

/** The request in a line, or `undefined` when the line is not one. */
function readLine(
  line: string,
): { id: number; adapter: string; request: Sent } | undefined {
  const value: unknown = JSON.parse(line);
  if (typeof value !== "object" || value === null) return undefined;
  if (!("id" in value) || typeof value.id !== "number") return undefined;
  if (!("adapter" in value) || typeof value.adapter !== "string")
    return undefined;
  if (!("request" in value)) return undefined;
  const request = value.request;
  if (typeof request !== "object" || request === null) return undefined;
  if (!("url" in request) || typeof request.url !== "string") return undefined;
  if (!("method" in request) || typeof request.method !== "string")
    return undefined;
  if (!("headers" in request) || !Array.isArray(request.headers))
    return undefined;
  if (!("body" in request)) return undefined;
  const headers: [string, string][] = [];
  for (const pair of request.headers) {
    if (
      Array.isArray(pair) &&
      typeof pair[0] === "string" &&
      typeof pair[1] === "string"
    ) {
      headers.push([pair[0], pair[1]]);
    }
  }
  const body = typeof request.body === "string" ? request.body : null;
  return {
    id: value.id,
    adapter: value.adapter,
    request: { url: request.url, method: request.method, headers, body },
  };
}

/** The bytes of a base64 body, by Node's own `Buffer`. */
function bytesOf(body: string | null): Uint8Array {
  return body === null ? new Uint8Array(0) : Buffer.from(body, "base64");
}

/** Runs one request through `adapter`, as its platform would. */
async function serve(adapter: string, sent: Sent): Promise<Response> {
  const bytes = bytesOf(sent.body);
  const request = new Request(sent.url, {
    method: sent.method,
    headers: sent.headers,
    ...(bytes.byteLength === 0 ? {} : { body: bytes }),
  });
  if (adapter === "http") return await http(request);
  if (adapter === "azure") {
    const init = await azure({
      method: request.method,
      url: request.url,
      headers: [...request.headers],
      arrayBuffer: async () => await request.arrayBuffer(),
    });
    return new Response(init.body, {
      status: init.status,
      headers: init.headers,
    });
  }
  // A Function URL's payload format 2.0: a JSON body as text, any other base64.
  const url = new URL(request.url);
  const text = (request.headers.get("content-type") ?? "").includes("json");
  const result = await lambda({
    version: "2.0",
    rawPath: url.pathname,
    rawQueryString: url.search.slice(1),
    headers: Object.fromEntries(request.headers),
    ...(bytes.byteLength === 0
      ? {}
      : text
        ? { body: new TextDecoder().decode(bytes), isBase64Encoded: false }
        : {
            body: Buffer.from(bytes).toString("base64"),
            isBase64Encoded: true,
          }),
    requestContext: { domainName: url.host, http: { method: request.method } },
  });
  return new Response(Buffer.from(result.body, "base64"), {
    status: result.statusCode,
    headers: result.headers,
  });
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const read = readLine(line);
  if (read === undefined) return;
  void serve(read.adapter, read.request)
    .then(async (response) => {
      const body = Buffer.from(await response.arrayBuffer()).toString("base64");
      process.stdout.write(
        `${JSON.stringify({
          id: read.id,
          response: {
            status: response.status,
            headers: [...response.headers],
            body,
          },
        })}\n`,
      );
    })
    .catch((error: unknown) => {
      process.stdout.write(
        `${JSON.stringify({ id: read.id, error: String(error) })}\n`,
      );
    });
});
process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
