/**
 * What streams and kept replies do under `@Encrypted()`. Each step is
 * asserted, against what went over the wire as well as what the client read.
 *
 * ```bash
 * bun 16-encryption/streams.ts
 * ```
 *
 * - **`@Sse()` and `StreamableFile`** are encrypted as they are sent. The
 *   browser's `EventSource` cannot decrypt: read `response.body` of
 *   `encryptedFetch()`. A file's name (`Content-Disposition`) is sealed with
 *   the reply: the client reads it from the opened one.
 * - **`rawBody: true`** gives the opened bytes on `req.rawBody`.
 * - **`BunCacheInterceptor`** keeps the plain reply on the server, and it is
 *   encrypted anew for each reader: the handler runs once, the two readers'
 *   bytes on the wire differ.
 * - The app is in `modules/` (`app/streams-app.module.ts`, `streams/`).
 */
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { StreamsAppModule } from "./modules/app/streams-app.module";
import { MARKER, PricesService } from "./modules/streams/streams.service";
import "reflect-metadata";

title("Streams and kept replies under @Encrypted()");

const keys = generateEncryptionKeys();
const adapter = new BunHttpAdapter(0);
const app = await NestFactory.create(
  StreamsAppModule.forRoot(keys.privateKey),
  adapter,
  { logger: false, abortOnError: false, rawBody: true },
);
await app.init();

/** A reader with keys of its own, and what its last reply looked like on the wire. */
function reader() {
  const seen = { wire: "", headers: new Headers() };
  const send = encryptedFetch(createEncryptor({ publicKeys: keys.publicKey }), {
    fetch: async (request) => {
      const answer = await adapter.fetch(request);
      seen.wire = await answer.clone().text();
      seen.headers = answer.headers;
      return answer;
    },
  });
  return { send, seen };
}

try {
  /* ---------------------------------------------------------------- */
  step("@Sse(): each event encrypted as it is sent");

  const ada = reader();
  const events = await ada.send("http://localhost/events");
  const text = await events.text();
  const sent = text
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => (JSON.parse(line.slice(5)) as { n: number }).n);
  checkEqual("the client reads three events", sent, [0, 1, 2]);
  check(
    "none of them crossed the wire in plain text",
    !ada.seen.wire.includes(MARKER) && ada.seen.wire.length > 0,
    ada.seen.wire.slice(0, 60),
  );

  /* ---------------------------------------------------------------- */
  step("StreamableFile: the body and its name encrypted");

  const report = await ada.send("http://localhost/report");
  checkEqual(
    "the client reads the file",
    await report.text(),
    `report: ${MARKER}\n`,
  );
  checkEqual(
    "its name is sealed with it: no Content-Disposition on the wire",
    ada.seen.headers.get("content-disposition"),
    null,
  );
  checkEqual(
    "the client reads the name from the opened reply",
    report.headers.get("content-disposition"),
    'attachment; filename="report.txt"',
  );
  check(
    "the file's bytes did not cross in plain text",
    !ada.seen.wire.includes(MARKER),
  );

  /* ---------------------------------------------------------------- */
  step("rawBody: true, the opened bytes on req.rawBody");

  const body = JSON.stringify({ note: MARKER });
  const raw = await ada.send("http://localhost/raw", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  checkEqual("req.rawBody holds the plaintext", await raw.json(), {
    bytes: body.length,
    text: body,
  });

  /* ---------------------------------------------------------------- */
  step("BunCacheInterceptor: kept plain, encrypted anew for each reader");

  const grace = reader();
  const first = (await (await ada.send("http://localhost/price")).json()) as {
    read: number;
  };
  const adaWire = ada.seen.wire;
  const second = (await (
    await grace.send("http://localhost/price")
  ).json()) as {
    read: number;
  };
  checkEqual(
    "both read the same kept reply",
    [first.read, second.read],
    [1, 1],
  );
  checkEqual("the handler ran once", app.get(PricesService).reads, 1);
  check(
    "each reader's bytes on the wire are its own, neither in plain text",
    adaWire !== grace.seen.wire &&
      !adaWire.includes(MARKER) &&
      !grace.seen.wire.includes(MARKER),
  );

  /* ---------------------------------------------------------------- */
  step("A plain request to any of them: 415");

  checkEqual(
    "GET /report without encryption",
    (await adapter.fetch("/report")).status,
    415,
  );
} finally {
  await app.close();
}

summary();
