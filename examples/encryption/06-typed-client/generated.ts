/**
 * The typed client. `encryptRoutes()` is a middleware for `@bunnery/client`
 * that encrypts the routes which have `encryptedRoute()`. The calls and their
 * types stay as they were, and the generated manifest says which routes.
 *
 * ```bash
 * bun 06-typed-client/generated.ts
 * bun run check:client   # in examples/encryption: is api.gen.ts still true?
 * ```
 *
 * - **The server marks its routes.** `encryptedRoute()` puts
 *   `x-bunnery-encryption` in the OpenAPI document, and `bun-client generate`
 *   writes `encrypted: true` for it in `helpers/api.gen.ts`.
 * - **Generate it again after you encrypt a route**, and run `--check` in CI.
 *   Until then the page sends that route in plain text, which the server
 *   refuses after it has travelled.
 * - **Put it last in `middleware`.** What is before it sees the plain request
 *   and the plain reply; what is after it, the encrypted ones.
 * - It works the same for a declared error, a retry and an event stream.
 */
import type { EncryptedResponse } from "@bunnery/encryption";
import { createClient } from "@bunnery/client";
import { runCli } from "@bunnery/client/codegen";
import { sse as openStream } from "@bunnery/client/sse";
import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";
import { join } from "node:path";
import { createApp, keys, serve } from "../shared/app";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { createShop } from "./helpers/api";
import type { Routes } from "./helpers/api.gen";
import { manifest } from "./helpers/api.gen";

title("The typed client, from a generated manifest");

const app = createApp();
app.use(createShop());
const { proxy, close } = await serve(app);

/** What a middleware before `encryptRoutes()` sees: a log of your own, say. */
const log: string[] = [];
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const api = createClient<Routes>({
  baseUrl: proxy.url,
  manifest,
  middleware: [
    async (ctx, next) => {
      if (ctx.request.method === "POST")
        log.push(await ctx.request.clone().text());
      return next();
    },
    encryptRoutes(encryptor, { manifest }), // last
  ],
});

try {
  /* ---------------------------------------------------------------- */
  step("The committed manifest is what the server says");

  const code = await runCli(
    [
      "generate",
      "--module",
      "06-typed-client/helpers/api.ts",
      "--out",
      "06-typed-client/helpers/api.gen.ts",
      "--check",
    ],
    { cwd: join(import.meta.dir, ".."), stdout: () => {}, stderr: console.log },
  );
  checkEqual("bun-client generate --check", code, 0);
  checkEqual(
    "it marks what encryptedRoute() covers",
    Object.entries(manifest)
      .filter(([, route]) => "encrypted" in route && route.encrypted)
      .map(([key]) => key),
    ["POST /payments/:id", "GET /payments/:id/events"],
  );

  /* ---------------------------------------------------------------- */
  step("A call, typed as before");

  const search = await api.post("/search", { body: { text: "marker-search" } });
  checkEqual(
    "a route without encryption works",
    search.ok && search.data.text,
    "marker-search",
  );
  check("and the proxy reads it", proxy.saw("marker-search"));

  const paid = await api.post("/payments/:id", {
    params: { id: "42" },
    body: { card: "marker-card-4242" },
  });
  checkEqual("an encrypted one works the same", paid.ok && paid.data, {
    id: "42",
    last4: "4242",
  });
  check("and the proxy does not read it", !proxy.saw("marker-card"));
  checkEqual(
    "the response says so",
    (paid.response as EncryptedResponse).encrypted,
    true,
  );
  show("a middleware before it saw", log);
  checkEqual("a middleware before it sees plain text", log, [
    JSON.stringify({ text: "marker-search" }),
    JSON.stringify({ card: "marker-card-4242" }),
  ]);

  /* ---------------------------------------------------------------- */
  step("A declared error is decrypted and typed");

  const refused = await api.post("/payments/:id", {
    params: { id: "42" },
    body: { card: "0000" },
  });
  if (!refused.ok && refused.status === 402) {
    // `code` is the literal "CARD_REFUSED" in the types.
    checkEqual("the page reads why", refused.error, {
      code: "CARD_REFUSED",
      reason: "marker-of-a-reason",
    });
  } else {
    check("a 402 was expected", false, refused);
  }
  check("the proxy does not", !proxy.saw("marker-of-a-reason"));

  /* ---------------------------------------------------------------- */
  step("An event stream");

  const names: string[] = [];
  const stream = openStream(api, "GET /payments/:id/events", {
    params: { id: "42" },
  });
  for await (const { data } of stream) {
    names.push(data.name); // typed
    if (names.length === 2) break;
  }
  checkEqual("its events arrive", names, ["marker-started", "marker-done"]);
  check("and the proxy does not read them", !proxy.saw("marker-started"));

  /* ---------------------------------------------------------------- */
  step("Mistakes that would send plain text are refused");

  await checkRejects(
    "a manifest from before the routes were encrypted",
    () => encryptRoutes(encryptor, { manifest: { "POST /search": {} } }),
    { name: "TypeError" },
  );
  const { length } = log;
  await checkRejects(
    "an address in place of a route",
    () =>
      api.post("/payments/42" as "/payments/:id", {
        params: { id: "42" },
        body: { card: "marker-mistake" },
      }),
    { name: "TypeError" },
  );
  checkEqual("the call was made", log.length, length + 1);
  check("and nothing was sent", !proxy.saw("marker-mistake"));
} finally {
  await close();
}

summary();
