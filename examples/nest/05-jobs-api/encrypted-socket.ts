/**
 * The jobs management API's live events encrypted, on Nest:
 * `BunJobsApiModule.forRootAsync()` injects `DECRYPTOR` from the app's
 * `EncryptionModule` and passes it as `websocket.encryption.decryptor`.
 * Each step is asserted.
 *
 * ```bash
 * bun 05-jobs-api/encrypted-socket.ts
 * ```
 *
 * - `/meta` tells a client the socket is encrypted before it connects.
 * - A plain client (`bun-jobs.v1`) is refused at the upgrade with `400
 *   UNSUPPORTED_SUBPROTOCOL`, before any socket exists.
 * - On `bun-jobs.v1.encrypted` the socket opens, and a first message that
 *   is not a hello closes it with `1008`.
 * - The app module is in `modules/`, one role per file.
 */
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import {
  JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
  JOBS_API_WS_SUBPROTOCOL,
} from "@bunnery/jobs/api/contract";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { EncryptedJobsModule } from "./modules/encrypted-jobs.module";
import "reflect-metadata";

title("Encrypted live events with BunJobsApiModule");

const keys = generateEncryptionKeys();
const adapter = new BunHttpAdapter(0);
const app = await NestFactory.create(
  EncryptedJobsModule.forRoot({ keys: keys.privateKey }),
  adapter,
  { logger: false, abortOnError: false },
);
await app.listen(0, "127.0.0.1");
const port = (app.getHttpServer() as { port: number }).port;
const socketUrl = `ws://127.0.0.1:${port}/admin/jobs/ws`;

/** The upgrade's answer on `protocol`, when it is refused before a socket exists. */
async function upgrade(protocol: string): Promise<[number, string]> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/admin/jobs/ws`, {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-protocol": protocol,
      },
      // An upgrade that is accepted never finishes this fetch.
      signal: AbortSignal.timeout(5_000),
    });
    const body = (await response.json()) as { code: string };
    return [response.status, body.code];
  } catch {
    return [101, "accepted"];
  }
}

/** Opens a socket on `protocol` and sends `first`, answering how it ended (no code after 5 s open). */
function open(protocol: string, first: string) {
  return new Promise<{ opened: boolean; code: number | null }>((resolve) => {
    const ws = new WebSocket(socketUrl, protocol);
    let opened = false;
    ws.onopen = () => {
      opened = true;
      ws.send(first);
    };
    ws.onclose = (event) => resolve({ opened, code: event.code });
    ws.onerror = () => {
      if (!opened) resolve({ opened, code: null });
    };
    // A socket left open answers no close code.
    setTimeout(() => {
      resolve({ opened, code: null });
      ws.close();
    }, 5_000);
  });
}

try {
  /* ---------------------------------------------------------------- */
  step("/meta says the socket is encrypted");

  const meta = (await (await adapter.fetch("/admin/jobs/meta")).json()) as {
    websocket: { encrypted: boolean } | null;
  };
  checkEqual("websocket.encrypted", meta.websocket?.encrypted, true);

  /* ---------------------------------------------------------------- */
  step("A plain client is refused at the upgrade");

  checkEqual(
    "400 UNSUPPORTED_SUBPROTOCOL",
    await upgrade(JOBS_API_WS_SUBPROTOCOL),
    [400, "UNSUPPORTED_SUBPROTOCOL"],
  );

  /* ---------------------------------------------------------------- */
  step("On bun-jobs.v1.encrypted, the socket opens and wants a hello");

  checkEqual(
    "opened, then closed 1008 on a first message that is not a hello",
    await open(
      JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
      JSON.stringify({ type: "subscribe", id: "s1", channels: ["queues"] }),
    ),
    { opened: true, code: 1008 },
  );
} finally {
  await app.close();
}

summary();
