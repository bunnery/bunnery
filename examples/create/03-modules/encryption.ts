/**
 * `--with encryption`: an app whose requests and replies are encrypted end
 * to end, made and run as a user runs it.
 *
 * ```bash
 * bun 03-modules/encryption.ts
 * ```
 *
 * - **What it adds**: `src/encryption.ts` (the private keys from
 *   `ENCRYPTION_PRIVATE_KEYS`, `GET /encryption-keys` answering the public
 *   key, and `POST /secure/echo` behind `encryptedRoute()`, which takes
 *   encrypted requests only and refuses a copy of one), the encrypting typed
 *   client `src/client/encrypted.ts`, `test/encryption.test.ts`,
 *   @bunnery/encryption, and the `ENCRYPTION_PRIVATE_KEYS` setting
 *   (required, never given a value).
 * - **The setting**: unset, or the example's placeholder, the app refuses to
 *   start and says which; with the private key `keygen` makes, it starts.
 * - **The app answers**: its public key; an encrypted request, encrypted
 *   (`response.encrypted`); a plain one with `415`, a copy of an encrypted
 *   one with `409`, and one encrypted for another key with `422`. The
 *   negative control: an app made without it has no such route.
 * - The apps are made in temporary folders with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { json, makeApp, manifestOf, readJson } from "../shared/app";

title("--with encryption: requests and replies encrypted end to end");

const app = await makeApp({ modules: ["encryption"] });
const plain = await makeApp();

/** A key pair, as `bunx @bunnery/encryption keygen` prints one. */
const keys = generateEncryptionKeys();

/** What a start that is refused printed, or `undefined` when it started. */
async function refused(
  settings: Record<string, string>,
): Promise<string | undefined> {
  try {
    const running = await app.start(settings);
    await running.stop();
    return undefined;
  } catch (error) {
    return String(error);
  }
}

try {
  step("what it adds to the app");
  const manifest = manifestOf(app.dir);
  check(
    "src/encryption.ts, the encrypting client, and their test",
    [
      "src/encryption.ts",
      "src/client/encrypted.ts",
      "test/encryption.test.ts",
    ].every((path) => existsSync(join(app.dir, path))),
  );
  check(
    "the @bunnery/encryption dependency",
    "@bunnery/encryption" in manifest.dependencies,
  );
  check(
    "ENCRYPTION_PRIVATE_KEYS is required and has no value",
    /# Required\n# Values: private keys \(bxk1\.…\), comma-separated, the current one first\n# Example: bxk1\.change-me\nENCRYPTION_PRIVATE_KEYS=\n/.test(
      readFileSync(join(app.dir, ".env.example"), "utf8"),
    ),
  );
  check(
    "the tests get a key pair made for the run",
    readFileSync(join(app.dir, "test/setup.ts"), "utf8").includes(
      "Bun.env.ENCRYPTION_PRIVATE_KEYS = generateEncryptionKeys().privateKey;",
    ),
  );
  check(
    "the generated map marks POST /secure/echo encrypted",
    /"POST \/secure\/echo": \{[^}]*encrypted: true/.test(
      readFileSync(join(app.dir, "src/client/api.gen.ts"), "utf8"),
    ),
  );
  check(
    "negative control: an app made without it has none of that",
    !existsSync(join(plain.dir, "src/encryption.ts")) &&
      !readFileSync(join(plain.dir, ".env.example"), "utf8").includes(
        "ENCRYPTION_PRIVATE_KEYS",
      ),
  );

  step("the keys: refused unset and as the placeholder, then started");
  check(
    "unset: refused, naming the key and how to make one",
    (await refused({}))?.includes(
      "ENCRYPTION_PRIVATE_KEYS: is not set; make a key pair with `bunx @bunnery/encryption keygen`",
    ) === true,
  );
  check(
    "the example's placeholder: refused",
    (await refused({ ENCRYPTION_PRIVATE_KEYS: "bxk1.change-me" }))?.includes(
      "ENCRYPTION_PRIVATE_KEYS: is still the example's placeholder",
    ) === true,
  );

  step("an encrypted request, answered encrypted");
  const running = await app.start({ ENCRYPTION_PRIVATE_KEYS: keys.privateKey });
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

  step("what it refuses");
  const plainPost = await running.fetch(
    "/secure/echo",
    json("POST", { text: "4242" }),
  );
  checkEqual("a plain request: 415", plainPost.status, 415);
  checkEqual(
    "its code",
    (await readJson(plainPost, z.object({ code: z.string() }))).code,
    "ENCRYPTION_REQUIRED",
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
  await running.stop();

  step("negative control: the app made without it has no such route");
  const without = await plain.start();
  checkEqual(
    "POST /secure/echo: 404",
    (await without.fetch("/secure/echo", json("POST", { text: "x" }))).status,
    404,
  );
  await without.stop();
} finally {
  app.remove();
  plain.remove();
}

summary();
