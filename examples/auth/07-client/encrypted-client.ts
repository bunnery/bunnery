/**
 * Encrypted sign-ins through the typed client: better-auth mounted with
 * `encryptedRoute()` in `mountAuth`'s `before`, its OpenAPI document marked
 * with `markEncrypted()`, the route map generated from it, and
 * `createAuthClient` with `encryptRoutes()` encrypting exactly the marked
 * routes.
 *
 * ```bash
 * bun 07-client/encrypted-client.ts
 * ```
 *
 * - `markEncrypted(document)` marks every operation; `{ paths }` marks only
 *   the paths (`"/sign-in/email"`) or operations (`"POST /sign-up/email"`)
 *   given, as the document writes them. A path the document lacks is a
 *   `TypeError`.
 * - `bun-client generate` carries the mark into the manifest
 *   (`encrypted: true`), which `encryptRoutes()` reads.
 * - A plain sign-in is refused `415 ENCRYPTION_REQUIRED`; the encrypted one
 *   answers encrypted and still sets the session cookie.
 * - `before` takes a list: a non-array is a `ConfigError`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import type { Routes } from "./modules/auth.gen";
import { mountAuth } from "@bunnery/auth";
import { createAuthClient } from "@bunnery/auth/client";
import type { RouteManifest } from "@bunnery/client";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";
import {
  encryptedRoute,
  markEncrypted,
  memoryReplayStore,
} from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { jsonPost, ORIGIN, PASSWORD } from "../shared/auth";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { makeClientAuth } from "./modules/auth";

title("Encrypted sign-ins through the typed client");

const EXTENSION = "x-bunnery-encryption";
const auth = makeClientAuth();

/* ------------------------------------------------------------------ */
step("markEncrypted(): every operation, or the ones named");

type Operations = Record<string, Record<string, unknown>>;
const document = (await auth.api.generateOpenAPISchema()) as unknown as {
  paths: Record<string, Operations>;
};
const marked = (
  method: string,
  path: string,
  doc: { paths: Record<string, Operations> },
) => doc.paths[path]?.[method]?.[EXTENSION] !== undefined;
const all = markEncrypted(document);
check(
  "with no options: every operation",
  Object.entries(all.paths).every(([path, item]) =>
    Object.keys(item)
      .filter((key) => ["get", "post"].includes(key))
      .every((method) => marked(method, path, all)),
  ),
);
const some = markEncrypted(document, {
  paths: ["/sign-in/email", "POST /sign-up/email"],
});
checkEqual(
  "with paths: sign-in and sign-up, not sign-out",
  [
    marked("post", "/sign-in/email", some),
    marked("post", "/sign-up/email", some),
    marked("post", "/sign-out", some),
  ],
  [true, true, false],
);
checkEqual(
  "the document passed in is left as it was",
  marked("post", "/sign-in/email", document),
  false,
);
await checkRejects(
  "a path the document lacks",
  () => markEncrypted(document, { paths: ["/sign-in/fax"] }),
  {
    name: "TypeError",
    message: /no path "\/sign-in\/fax"/,
  },
);

/* ------------------------------------------------------------------ */
step("bun-client generate carries the mark into the manifest");

const work = mkdtempSync(join(tmpdir(), "examples-encrypted-client-"));
let manifest: RouteManifest<Routes>;
try {
  const module = join(work, "auth-openapi.ts");
  await Bun.write(
    module,
    `export default () => (${JSON.stringify({ openapi: some })});\n`,
  );
  // @bunnery/client's `bun-client` command (its package.json `bin`).
  const pkg = Bun.resolveSync("@bunnery/client/package.json", import.meta.dir);
  const bin = ((await Bun.file(pkg).json()) as { bin: Record<string, string> })
    .bin["bun-client"];
  const cli = join(dirname(pkg), bin);
  const generate = Bun.spawnSync(
    [
      process.execPath,
      cli,
      "generate",
      "--module",
      module,
      "--out",
      join(work, "auth.gen.ts"),
    ],
    {
      cwd: import.meta.dir,
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  checkEqual("generate exits 0", generate.exitCode, 0);
  ({ manifest } = (await import(join(work, "auth.gen.ts"))) as {
    manifest: RouteManifest<Routes>;
  });
} finally {
  rmSync(work, { recursive: true, force: true });
}
const encryptedKeys = Object.entries(manifest)
  .filter(([, entry]) => (entry as { encrypted?: boolean }).encrypted === true)
  .map(([key]) => key)
  .sort();
checkEqual("encrypted: true on the two routes marked", encryptedKeys, [
  "POST /sign-in/email",
  "POST /sign-up/email",
]);

/* ------------------------------------------------------------------ */
step("The server: encryptedRoute() in mountAuth's before");

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });
const app = new BunHttpAdapter(0, { logger: noopLogger });
mountAuth(app, auth, {
  before: [
    encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
  ],
});
const server = await app.listen(0, "127.0.0.1");
const baseUrl = `http://127.0.0.1:${server.port}/api/auth`;

const plain = await fetch(
  `${baseUrl}/sign-in/email`,
  jsonPost({ email: "ada@example.com", password: PASSWORD }),
);
checkEqual(
  "a plain sign-in: 415 ENCRYPTION_REQUIRED",
  [plain.status, ((await plain.json()) as { code: string }).code],
  [415, "ENCRYPTION_REQUIRED"],
);

/* ------------------------------------------------------------------ */
step("The client: encryptRoutes() with the generated manifest");

const sealedBodies: boolean[] = [];
const client = createAuthClient<Routes>({
  baseUrl,
  manifest,
  headers: { origin: ORIGIN },
  middleware: [
    encryptRoutes(createEncryptor({ publicKeys: keys.publicKey }), {
      manifest,
    }),
  ],
  fetch: async (input, init) => {
    const request = new Request(input, init);
    sealedBodies.push(
      request.headers.get(EXTENSION) !== null ||
        (request.headers.get("content-type") ?? "").includes("encrypted"),
    );
    return await fetch(request);
  },
});
const signedUp = await client.post("/sign-up/email", {
  body: { email: "ada@example.com", password: PASSWORD, name: "Ada" },
});
checkEqual("sign-up, encrypted: 200", signedUp.status, 200);
const signedIn = await client.post("/sign-in/email", {
  body: { email: "ada@example.com", password: PASSWORD },
});
show("sign-in", { status: signedIn.status, ok: signedIn.ok });
checkEqual("sign-in, encrypted: 200", signedIn.status, 200);
check(
  "its answer opened: the user's e-mail",
  JSON.stringify(signedIn.data).includes("ada@example.com"),
  signedIn.data,
);
check(
  "the session cookie still set",
  signedIn.response.headers
    .getSetCookie()
    .some((line) => line.includes("session_token")),
);
checkEqual("both requests went sealed", sealedBodies, [true, true]);

/* ------------------------------------------------------------------ */
step("before takes a list");

await checkRejects(
  "a single middleware, not in a list",
  () =>
    mountAuth(new BunHttpAdapter(0, { logger: noopLogger }), auth, {
      before: encryptedRoute(decryptor) as never,
    }),
  { name: "ConfigError" },
);

await app.close();
summary();
