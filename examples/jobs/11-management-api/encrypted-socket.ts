/**
 * `websocket.encryption` on `createJobsApi()`, from the server's side: what
 * `/meta` tells a client, a plain client refused at the upgrade, a first
 * message that does not open, `allowPlain: true` while clients move over,
 * and the refusals when the API is created.
 *
 * ```bash
 * bun 11-management-api/encrypted-socket.ts
 * ```
 *
 * - `/meta`'s `websocket.encrypted` is `true`, so a client that can encrypt
 *   knows before it connects.
 * - A plain client (subprotocol `bun-jobs.v1`) is refused at the upgrade
 *   with `400 UNSUPPORTED_SUBPROTOCOL`, before any socket exists.
 * - On `bun-jobs.v1.encrypted` (`JOBS_API_WS_ENCRYPTED_SUBPROTOCOL`), the
 *   client's first message agrees the keys; one that is refused closes the
 *   socket with `1008`.
 * - `allowPlain: true` takes plain connections beside encrypted ones.
 * - The encrypted console itself is `../../ui/jobs/` and
 *   `examples/docs/encryption/how-to/encrypt-the-consoles/`.
 */
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import {
  JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
  JOBS_API_WS_SUBPROTOCOL,
} from "@bunnery/jobs/api/contract";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { connectJobsSocket } from "./helpers/jobs-socket";

title("Encrypted live events (websocket.encryption)");

const CONFIG = { name: "ConfigError" } as const;
const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });
const jobs = new BunJobs({
  namespace: "examples-encrypted-socket",
  driver: new MemoryDriver(),
  publishEvents: true,
  logger: noopLogger,
});

/** An API with `encryption`, served on port 0 with its socket attached. */
async function serve(encryption: Record<string, unknown>) {
  const api = createJobsApi({
    jobs,
    basePath: "/jobs-api",
    authorize: () => true,
    logger: noopLogger,
    websocket: { encryption: { decryptor, ...encryption } },
  });
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  app.use(api.basePath, api.router);
  api.websocket!.attach(app);
  const server = await app.listen(0, "127.0.0.1");
  return {
    api,
    app,
    origin: `127.0.0.1:${server.port}`,
    url: `ws://127.0.0.1:${server.port}${api.websocket!.path}`,
  };
}

/** Opens a raw socket on `protocol`, answering how it ended. */
function open(url: string, protocol: string, first?: string) {
  return new Promise<{ opened: boolean; code: number | null }>((resolve) => {
    const ws = new WebSocket(url, protocol);
    let opened = false;
    ws.onopen = () => {
      opened = true;
      if (first !== undefined) ws.send(first);
    };
    ws.onclose = (event) => resolve({ opened, code: event.code });
    ws.onerror = () => {
      if (!opened) resolve({ opened, code: null });
    };
  });
}

const strict = await serve({});
try {
  /* ---------------------------------------------------------------- */
  step("/meta says the socket is encrypted");

  const meta = (await (await strict.app.fetch("/jobs-api/meta")).json()) as {
    websocket: { encrypted: boolean } | null;
  };
  show("/meta websocket", meta.websocket);
  checkEqual("websocket.encrypted", meta.websocket?.encrypted, true);

  /* ---------------------------------------------------------------- */
  step("A plain client is refused at the upgrade");

  const upgrade = await fetch(
    `http://${strict.origin}${strict.api.websocket!.path}`,
    {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-protocol": JOBS_API_WS_SUBPROTOCOL,
      },
    },
  );
  checkEqual("400", upgrade.status, 400);
  checkEqual(
    "UNSUPPORTED_SUBPROTOCOL",
    ((await upgrade.json()) as { code: string }).code,
    "UNSUPPORTED_SUBPROTOCOL",
  );
  checkEqual(
    "so a WebSocket on bun-jobs.v1 never opens",
    (await open(strict.url, JOBS_API_WS_SUBPROTOCOL)).opened,
    false,
  );

  /* ---------------------------------------------------------------- */
  step("On bun-jobs.v1.encrypted, a first message that is not a hello: 1008");

  const refused = await open(
    strict.url,
    JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
    JSON.stringify({ type: "subscribe", id: "s1", channels: ["queues"] }),
  );
  checkEqual("the socket opened", refused.opened, true);
  checkEqual("then closed 1008", refused.code, 1008);
} finally {
  await strict.app.close();
}

/* ------------------------------------------------------------------ */
step("allowPlain: true, while clients move over");

const lenient = await serve({ allowPlain: true });
try {
  const client = await connectJobsSocket(lenient.url);
  const hello = await client.next("hello");
  checkEqual("a plain client is greeted", hello.type, "hello");
  client.close();
  checkEqual(
    "and /meta still says encrypted",
    (
      (await (await lenient.app.fetch("/jobs-api/meta")).json()) as {
        websocket: { encrypted: boolean };
      }
    ).websocket.encrypted,
    true,
  );
} finally {
  await lenient.app.close();
}

/* ------------------------------------------------------------------ */
step("Refusals, when the API is created");

const make = (encryption: unknown) => () =>
  createJobsApi({
    jobs,
    basePath: "/jobs-api",
    authorize: () => true,
    logger: noopLogger,
    websocket: { encryption: encryption as never },
  });
await checkRejects("no decryptor", make({}), CONFIG);
await checkRejects(
  "a decryptor that is not one",
  make({ decryptor: {} }),
  CONFIG,
);
await checkRejects(
  "a path not starting with /",
  make({ decryptor, path: "jobs-api/ws" }),
  CONFIG,
);
await checkRejects(
  "allowPlain not a boolean",
  make({ decryptor, allowPlain: "yes" }),
  CONFIG,
);

await jobs.close();
summary();
