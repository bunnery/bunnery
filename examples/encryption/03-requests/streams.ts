/**
 * Streamed replies: lines of JSON, and server-sent events. Each piece is
 * encrypted as it is written and opened as it arrives, so the page sees it at
 * once and not at the end.
 *
 * ```bash
 * bun 03-requests/streams.ts
 * ```
 *
 * - The handler writes as it always did: `res.write()` and `res.sse()`.
 * - A browser's `EventSource` cannot decrypt. Read `response.body` instead:
 *   `readSse()` of `@bunnery/common/sse` is browser-safe and does that here.
 * - A stream that was cut off fails where it is read, so a page never takes
 *   half of a reply for all of it.
 */
import { BunRouter } from "@bunnery/common";
import { readSse } from "@bunnery/common/sse";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createApp, decryptor, keys, serve } from "../shared/app";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("Streamed replies");

/** Lets the handler write its second piece: the page does it, after it has read the first. */
let goOn = Promise.withResolvers<void>();

const routes = new BunRouter();
routes.get("/lines", async (_req, res) => {
  res.type("application/x-ndjson");
  res.write('{"line":"marker-one"}\n');
  await goOn.promise;
  await res.end('{"line":"marker-two"}\n');
});
routes.get("/events", async (_req, res) => {
  const stream = res.sse();
  await stream.send({ event: "step", data: "marker-one" });
  await goOn.promise;
  await stream.send({ event: "step", data: "marker-two" });
  stream.close();
});

const app = createApp();
app.use("/plain", routes);
app.use("/api", encryptedRoute(decryptor), routes);
const { proxy, close } = await serve(app);

const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const secureFetch = encryptedFetch(encryptor);

/** Reads the lines of `response`, and says so after the first. */
async function readLines(response: Response): Promise<string[]> {
  const lines: string[] = [];
  let rest = "";
  for await (const piece of response.body!.pipeThrough(
    new TextDecoderStream(),
  )) {
    const parts = (rest + piece).split("\n");
    rest = parts.pop() ?? "";
    for (const part of parts) {
      lines.push((JSON.parse(part) as { line: string }).line);
      goOn.resolve(); // the handler waits for this
    }
  }
  return lines;
}

/** Reads the events of `response`, and says so after the first. */
async function readEvents(response: Response): Promise<string[]> {
  const events: string[] = [];
  for await (const item of readSse(response.body!)) {
    if (item.kind !== "event") continue; // a comment, to keep it open
    events.push(item.data);
    goOn.resolve();
  }
  return events;
}

try {
  for (const [path, read] of [
    ["lines", readLines],
    ["events", readEvents],
  ] as const) {
    step(path === "lines" ? "Lines of JSON" : "Server-sent events");

    for (const way of ["plain", "encrypted"] as const) {
      goOn = Promise.withResolvers<void>();
      proxy.clear();
      const response = await (way === "plain"
        ? fetch(`${proxy.url}/plain/${path}`)
        : secureFetch(`${proxy.url}/api/${path}`));
      // The second piece is written only after the page has read the first.
      checkEqual(
        `${way}: the first piece arrives before the second is written`,
        await read(response),
        ["marker-one", "marker-two"],
      );
      checkEqual(
        `${way}: the proxy ${way === "plain" ? "reads" : "does not read"} it`,
        proxy.saw("marker"),
        way === "plain",
      );
    }
  }

  /* ---------------------------------------------------------------- */
  step("A stream that is cut off");

  /** A page whose replies lose their end on the way. */
  const cutOff = encryptedFetch(encryptor, {
    fetch: async (request) => {
      const reply = await fetch(request);
      const bytes = await reply.bytes();
      return new Response(bytes.slice(0, -10), reply);
    },
  });
  goOn.resolve();
  await checkRejects(
    "fails where it is read, so it never passes for the whole reply",
    async () => readLines(await cutOff(`${proxy.url}/api/lines`)),
    { name: "DecryptionError" },
  );
} finally {
  await close();
}

summary();
