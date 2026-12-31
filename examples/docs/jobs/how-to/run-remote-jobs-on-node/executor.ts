import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import process from "node:process";
import { buffer } from "node:stream/consumers";
import { createHttpHandler } from "@bunnery/jobs/adapters/http";
import type { RemoteJob } from "@bunnery/jobs/remote";

const placeholder = "replace-me-with-32-random-characters";
const secret = process.env.BUN_JOBS_SECRET ?? placeholder;
const port = 4000;

type Greeting = RemoteJob<{ name: string }>;

// The executor: a standard Request in, a Response out.
const handle = createHttpHandler({
  secret,
  handlers: {
    greet: (job: Greeting) => `Hello, ${job.data.name}`,
  },
});

/** Node's request as a `Request`, its body's exact bytes. */
async function toRequest(req: IncomingMessage): Promise<Request> {
  const url = `http://127.0.0.1:${port}${req.url ?? "/"}`;
  const method = req.method ?? "GET";
  const headers = new Headers();
  for (const [name, values] of Object.entries(req.headersDistinct)) {
    for (const value of values ?? []) headers.append(name, value);
  }
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { method, headers });
  }
  const body = await buffer(req);
  return new Request(url, { method, headers, body });
}

/** Writes the `Response`, each part of a stream as it comes. */
async function send(response: Response, res: ServerResponse) {
  res.statusCode = response.status;
  for (const [name, value] of response.headers) {
    res.appendHeader(name, value);
  }
  if (response.body !== null) {
    for await (const chunk of response.body) res.write(chunk);
  }
  res.end();
}

const server = createServer((req, res) => {
  void toRequest(req)
    .then(handle)
    .then(async (response) => await send(response, res));
});
server.listen(port, "127.0.0.1", () => {
  console.log(`Executor on http://127.0.0.1:${port}/`);
});
