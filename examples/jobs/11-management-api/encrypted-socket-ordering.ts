/**
 * The encrypted live-events socket beside `encryptedRoute()` on the API's
 * routes: that middleware refuses the socket's upgrade, which carries no
 * encrypted request, unless the socket is answered first. The three ways
 * out, each asserted, and the one that breaks.
 *
 * ```bash
 * bun 11-management-api/encrypted-socket-ordering.ts
 * ```
 *
 * - **Broken:** `encryptedRoute()` on the base path, then the socket: the
 *   upgrade is `415 ENCRYPTION_REQUIRED` and no socket opens.
 * - **Attach first:** `api.websocket.attach(app)` before `encryptedRoute()`,
 *   so the upgrade is answered first.
 * - **Another path:** `encryptedRoute()` mounted where the socket is not.
 * - **Its own port:** `websocket.port`, so the API's routes and the socket
 *   never share a pipeline.
 *
 * In each working layout the encrypted socket opens (and closes `1008` on a
 * first message that is not a hello, which only the socket's own handler
 * sends), and a plain HTTP call under `encryptedRoute()` is still `415`.
 */
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { JOBS_API_WS_ENCRYPTED_SUBPROTOCOL } from "@bunnery/jobs/api/contract";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("The encrypted socket beside encryptedRoute()");

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });
const jobs = new BunJobs({
  namespace: "examples-encrypted-socket-ordering",
  driver: new MemoryDriver(),
  publishEvents: true,
  logger: noopLogger,
});

/** How the host puts the API, its socket and `encryptedRoute()` together. */
type Layout = "route-first" | "attach-first" | "other-path" | "own-port";

/** The API served on port 0 in `layout`, and where its socket listens. */
async function serve(layout: Layout) {
  const api = createJobsApi({
    jobs,
    basePath: "/jobs-api",
    authorize: () => true,
    logger: noopLogger,
    websocket: {
      encryption: { decryptor },
      ...(layout === "own-port" ? { port: 0 } : {}),
    },
  });
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  const sealed = encryptedRoute(decryptor, {
    replay: { store: memoryReplayStore() },
  });
  if (layout === "attach-first") api.websocket!.attach(app);
  if (layout === "other-path") app.use(`${api.basePath}/queues`, sealed);
  else app.use(api.basePath, sealed);
  app.use(api.basePath, api.router);
  if (layout === "route-first" || layout === "other-path")
    api.websocket!.attach(app);
  const server = await app.listen(0, "127.0.0.1");
  const socketPort = layout === "own-port" ? api.websocket!.port! : server.port;
  return {
    api,
    app,
    http: `http://127.0.0.1:${server.port}`,
    socket: `ws://127.0.0.1:${socketPort}${api.websocket!.path}`,
    upgradeUrl: `http://127.0.0.1:${socketPort}${api.websocket!.path}`,
  };
}

/** The upgrade's answer when it is refused before any socket exists. */
async function upgrade(url: string): Promise<{ status: number; code: string }> {
  const response = await fetch(url, {
    headers: {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      "sec-websocket-protocol": JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
    },
  });
  const body = (await response.json().catch(() => ({}))) as { code?: string };
  return { status: response.status, code: body.code ?? "" };
}

/** Opens the encrypted socket and sends a first message that is not a hello. */
function open(url: string) {
  return new Promise<{ opened: boolean; code: number | null }>((resolve) => {
    const ws = new WebSocket(url, JOBS_API_WS_ENCRYPTED_SUBPROTOCOL);
    let opened = false;
    ws.onopen = () => {
      opened = true;
      ws.send(
        JSON.stringify({ type: "subscribe", id: "s1", channels: ["queues"] }),
      );
    };
    ws.onclose = (event) => resolve({ opened, code: event.code });
    ws.onerror = () => {
      if (!opened) resolve({ opened, code: null });
    };
  });
}

/* ------------------------------------------------------------------ */
step("Broken: encryptedRoute() on the base path, then the socket");

const broken = await serve("route-first");
try {
  checkEqual(
    "the upgrade is refused: 415 ENCRYPTION_REQUIRED",
    await upgrade(broken.upgradeUrl),
    { status: 415, code: "ENCRYPTION_REQUIRED" },
  );
  checkEqual("so no socket opens", (await open(broken.socket)).opened, false);
} finally {
  await broken.app.close();
  await broken.api.close();
}

const encryptor = createEncryptor({ publicKeys: keys.publicKey });

for (const [layout, label] of [
  ["attach-first", "Attach the socket first"],
  ["other-path", "encryptedRoute() on a path the socket is not under"],
  ["own-port", "The socket on its own port (websocket.port)"],
] as const) {
  /* ---------------------------------------------------------------- */
  step(label);

  const site = await serve(layout);
  try {
    const socket = await open(site.socket);
    checkEqual(
      "the encrypted socket opens, and its own handler answers: 1008",
      socket,
      { opened: true, code: 1008 },
    );
    const plain = await fetch(`${site.http}/jobs-api/queues`);
    checkEqual(
      "a plain call under encryptedRoute() is still 415",
      plain.status,
      415,
    );
    const sealedFetch = encryptedFetch(encryptor);
    const queues = await sealedFetch(`${site.http}/jobs-api/queues`);
    check(
      "and an encrypted one is answered, encrypted",
      queues.status === 200 && queues.encrypted,
      { status: queues.status, encrypted: queues.encrypted },
    );
  } finally {
    await site.app.close();
    await site.api.close();
  }
}

summary();
