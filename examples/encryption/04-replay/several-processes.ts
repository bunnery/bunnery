/**
 * Refusing copies in several processes: `replayStore(cache)` keeps the ids in
 * a @bunnery/cache cache that they share. Here are two server processes over
 * one SQLite file; with Redis or Postgres they can be on different machines.
 *
 * ```bash
 * bun 04-replay/several-processes.ts
 * ```
 *
 * - The driver must count in one step across processes. The Redis, Postgres,
 *   MySQL, MariaDB, SQLite and MongoDB drivers do.
 * - While the store is down, requests fail: none is let through unchecked.
 * - Use a server that does not drop keys when it is full. For Redis that is
 *   `maxmemory-policy noeviction`.
 * - The control is the same two processes with `memoryReplayStore()`: each
 *   has seen nothing of the other, so each handles the copy.
 */
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { json, keys } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { startProxy } from "../shared/proxy";

title("Refusing copies in several processes");

/** Starts a server process, and answers where it listens. */
async function startServer(file?: string) {
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, "helpers/server.ts")],
    {
      env: {
        ...process.env,
        ENCRYPTION_PRIVATE_KEYS: keys.privateKey,
        ...(file === undefined ? {} : { REPLAY_FILE: file }),
      },
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  const { value } = await child.stdout.getReader().read();
  const port = Number(new TextDecoder().decode(value));
  if (!(port > 0)) throw new Error("the server process did not start");
  return { url: `http://127.0.0.1:${port}`, child };
}

const directory = await mkdtemp(join(tmpdir(), "encryption-replay-"));
const encryptor = createEncryptor({ publicKeys: keys.publicKey });

/** Sends one payment to the first process, then ten copies to both at once. */
async function attack(file?: string) {
  const [a, b] = await Promise.all([startServer(file), startServer(file)]);
  const proxy = startProxy(a.url);
  try {
    let copy: Request | undefined;
    const secureFetch = encryptedFetch(encryptor, {
      fetch: (request) => {
        copy = request.clone() as Request;
        return fetch(request);
      },
    });
    const first = await secureFetch(
      `${proxy.url}/payments`,
      json({ card: "marker-card" }),
    );
    const bytes = await copy!.bytes();
    const { headers } = copy!;
    const copies = await Promise.all(
      Array.from({ length: 10 }, async (_, index) => {
        const { url } = index % 2 === 0 ? a : b;
        const reply = await fetch(`${url}/payments`, {
          method: "POST",
          headers,
          body: bytes,
        });
        return reply.status;
      }),
    );
    return {
      first: first.status,
      accepted: copies.filter((status) => status === 200).length,
      refused: copies.filter((status) => status === 409).length,
      seen: proxy.saw("marker-card"),
    };
  } finally {
    await proxy.close();
    for (const { child } of [a, b]) {
      child.kill();
      await child.exited;
    }
  }
}

try {
  step("Ten copies, in two processes that share their ids");
  const shared = await attack(join(directory, "ids.sqlite"));
  show("result", shared);
  checkEqual("the payment itself", shared.first, 200);
  checkEqual("every copy is refused, in both", shared.refused, 10);
  check("and nobody on the way read the payment", !shared.seen);

  step("The control: each process has its own ids");
  const apart = await attack();
  show("result", apart);
  checkEqual("the other process handles one copy", apart.accepted, 1);
} finally {
  await rm(directory, { recursive: true, force: true });
}

summary();
