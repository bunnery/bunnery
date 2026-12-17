/**
 * The typed client of a Nest app with encrypted routes. `@Encrypted()` marks
 * its routes in the OpenAPI document, `bun-client generate` writes
 * `encrypted: true` for them, and `encryptRoutes()` encrypts those calls.
 *
 * ```bash
 * bun 16-encryption/generated-client.ts   # from examples/nest
 * bun run gen:client                      # after a route changes
 * bun run check:client                    # in CI: exit 1 when it is stale
 * ```
 *
 * - A document of `@nestjs/swagger` has the same mark.
 * - Generate it again after you add `@Encrypted()` to a route. Until then the
 *   page sends it in plain text, which the server refuses after it travelled.
 */
import type { Routes } from "./helpers/api.gen";
import { createClient } from "@bunnery/client";
import { runCli } from "@bunnery/client/codegen";
import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";
import { join } from "node:path";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { keys, serveApp } from "./helpers/api";
import { manifest } from "./helpers/api.gen";

title("The typed client of encrypted Nest routes");

const { proxy, close } = await serveApp();
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const api = createClient<Routes>({
  baseUrl: proxy.url,
  manifest,
  headers: { "x-account": "ada" },
  middleware: [encryptRoutes(encryptor, { manifest })], // last
});

try {
  step("The committed manifest is what the controllers say");
  const code = await runCli(
    [
      "generate",
      "--module",
      "16-encryption/helpers/api.ts",
      "--out",
      "16-encryption/helpers/api.gen.ts",
      "--check",
    ],
    { cwd: join(import.meta.dir, ".."), stdout: () => {}, stderr: console.log },
  );
  checkEqual("bun-client generate --check", code, 0);
  checkEqual(
    "@Encrypted() on a method and on a controller",
    Object.entries(manifest)
      .filter(([, route]) => "encrypted" in route && route.encrypted)
      .map(([key]) => key)
      .sort(),
    [
      "GET /documents",
      "GET /payments/:id",
      "POST /documents",
      "POST /payments",
    ],
  );

  step("Calls, typed from the controllers");
  const body = { account: "ada", card: "marker card 4242" };
  const plain = await api.post("/payments/plain", { body });
  checkEqual("a plain route", plain.ok && plain.data.last4, "4242");
  check("the proxy reads it", proxy.saw("marker card"));
  proxy.clear();

  const paid = await api.post("/payments", { body });
  checkEqual("an encrypted one", paid.ok && paid.data.last4, "4242");
  const found = await api.get("/payments/:id", { params: { id: "2" } });
  checkEqual("a GET", found.ok && found.data, { id: "2", last4: "4242" });
  check("the proxy reads none of it", !proxy.saw("marker card"));
  check("the answers included", !proxy.saw("last4"));

  const missing = await api.get("/payments/:id", { params: { id: "99" } });
  checkEqual(
    "a declared 404, decrypted and typed",
    !missing.ok && missing.status === 404 && missing.error.message,
    "No such payment",
  );
} finally {
  await close();
}

summary();
