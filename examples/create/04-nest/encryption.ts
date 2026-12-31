/**
 * `--base nest --with encryption`: requests and replies encrypted end to end
 * on @bunnery/nest's `EncryptionModule`, made and run as a user runs it,
 * beside the common app with the same packages.
 *
 * ```bash
 * bun 04-nest/encryption.ts
 * ```
 *
 * - **What it adds**: `src/encryption/` (`AppEncryptionModule`: the
 *   private keys on `EncryptionModule`, `GET /encryption-keys` and
 *   `POST /secure/echo` marked `@Encrypted()`), the encrypting client
 *   `src/client/encrypted.ts` and their test. The setting is the common
 *   app's (`ENCRYPTION_PRIVATE_KEYS`, required), and the typed client's map
 *   is the common app's, which marks `POST /secure/echo` encrypted.
 * - **The keys**: unset, the app refuses to start and says which key.
 * - **The app answers as the common app does**: an encrypted
 *   `POST /secure/echo` is answered encrypted, and what was sent does not
 *   hold the text; a plain request is a `415` with the common app's body, a
 *   copy of one already received a `409`, and one encrypted for another key
 *   a `422`.
 * - The apps are made in temporary folders with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import type { RunningApp } from "../shared/app";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { json, makeApp, readJson } from "../shared/app";

title("--base nest --with encryption: EncryptionModule");

const app = await makeApp({ base: "nest", modules: ["encryption"] });
const twin = await makeApp({ modules: ["encryption"] });

/** A key pair, as `bunx @bunnery/encryption keygen` prints one. */
const keys = generateEncryptionKeys();

/** A plain `POST /secure/echo`: its status, type and body. */
async function plainEcho(running: RunningApp) {
  const response = await running.fetch(
    "/secure/echo",
    json("POST", { text: "4242" }),
  );
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    body: await response.json(),
  };
}

try {
  step("what it adds to the app");
  check(
    "src/encryption/, one role per file, the encrypting client, and their test",
    [
      "src/encryption/encryption.module.ts",
      "src/encryption/encryption.controller.ts",
      "src/encryption/encryption.dto.ts",
      "src/client/encrypted.ts",
      "test/encryption.test.ts",
    ].every((path) => existsSync(join(app.dir, path))),
  );
  checkEqual(
    "the same .env.example as the common app",
    readFileSync(join(app.dir, ".env.example"), "utf8"),
    readFileSync(join(twin.dir, ".env.example"), "utf8"),
  );
  check(
    "the map marks POST /secure/echo encrypted, as the common app's does",
    /"POST \/secure\/echo": \{[^}]*encrypted: true/.test(
      readFileSync(join(app.dir, "src/client/api.gen.ts"), "utf8"),
    ),
  );
  check(
    "negative control: the common app has src/encryption.ts, not src/encryption/",
    existsSync(join(twin.dir, "src/encryption.ts")) &&
      !existsSync(join(twin.dir, "src/encryption")),
  );

  step("the keys: refused unset");
  let unset: string | undefined;
  try {
    const started = await app.start({});
    await started.stop();
  } catch (error) {
    unset = String(error);
  }
  check(
    "unset: refused, naming the key and how to make one",
    unset?.includes(
      "ENCRYPTION_PRIVATE_KEYS: is not set; make a key pair with `bunx @bunnery/encryption keygen`",
    ) === true,
  );

  step("an encrypted request, answered encrypted");
  const settings = { ENCRYPTION_PRIVATE_KEYS: keys.privateKey };
  const running = await app.start(settings);
  const answered = await readJson(
    await running.fetch("/encryption-keys"),
    z.object({ publicKeys: z.array(z.string()) }),
  );
  checkEqual(
    "GET /encryption-keys: the pair's public key",
    answered.publicKeys,
    [keys.publicKey],
  );
  let copy: RequestInit | undefined;
  let sent: ArrayBuffer | undefined;
  const send = encryptedFetch(
    createEncryptor({ publicKeys: answered.publicKeys }),
    {
      // Keeps a copy of what was sent, as someone on the way could.
      fetch: async (request) => {
        sent = await request.clone().arrayBuffer();
        copy = {
          method: request.method,
          headers: new Headers(request.headers),
          body: sent,
        };
        return fetch(request);
      },
    },
  );
  const echo = await send(
    `${running.url}/secure/echo`,
    json("POST", { text: "4242 4242 4242 4242" }),
  );
  checkEqual("POST /secure/echo: 200", echo.status, 200);
  check("the answer came encrypted", echo.encrypted);
  checkEqual("and opens to the text", await echo.json(), {
    text: "4242 4242 4242 4242",
  });
  check(
    "what was sent is not the text",
    sent !== undefined &&
      !new TextDecoder().decode(sent).includes("4242 4242 4242 4242"),
  );

  step("what it refuses, as the common app does");
  const nestPlain = await plainEcho(running);
  const twinRunning = await twin.start(settings);
  const commonPlain = await plainEcho(twinRunning);
  await twinRunning.stop();
  checkEqual("a plain request: 415", nestPlain.status, 415);
  checkEqual(
    "the same status, type and body as the common app's",
    nestPlain,
    commonPlain,
  );
  checkEqual(
    "a copy of the encrypted request: 409",
    (await running.fetch("/secure/echo", copy)).status,
    409,
  );
  const other = encryptedFetch(
    createEncryptor({ publicKeys: [generateEncryptionKeys().publicKey] }),
  );
  checkEqual(
    "one encrypted for another key: 422",
    (await other(`${running.url}/secure/echo`, json("POST", { text: "x" })))
      .status,
    422,
  );
  checkEqual(
    "SIGTERM: Nest ends the process with the signal",
    await running.stop(),
    143,
  );
} finally {
  app.remove();
  twin.remove();
}

summary();
