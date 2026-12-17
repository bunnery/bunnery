/**
 * Errors, plain and encrypted. Once a request is opened, every answer to it is
 * encrypted: a validation error, an error handler's reply. What is refused
 * before that gets a plain JSON body with a `code`.
 *
 * ```bash
 * bun 03-requests/errors.ts
 * ```
 *
 * - `response.encrypted` is `false` for an error in plain text: anyone on the
 *   way may have written it, a proxy's `502` for example.
 * - **A success in plain text is never passed on**: `encryptedFetch()` throws
 *   a `PlaintextReplyError`, so a route that lost its `encryptedRoute()` is
 *   noticed at once.
 * - **No error says that the request did not run.** Somebody on the way can
 *   let a payment through and answer the page with something else. Put an
 *   idempotency key in the body of what must not happen twice.
 */
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { validate } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { z } from "zod";
import { createApp, decryptor, json, keys, serve } from "../shared/app";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Errors, plain and encrypted");

const Payment = z.object({ card: z.string().min(12, "marker-of-a-reason") });

const app = createApp();
app.use("/api", encryptedRoute(decryptor));
app.post(
  "/api/payments",
  validate({ body: Payment }, { onFailure: "respond" }),
  (_req, res) => void res.json({ ok: true }),
);
app.post("/api/broken", () => {
  throw new Error("marker-of-a-crash");
});
app.post("/forgotten", (_req, res) => void res.json({ ok: true })); // no encryptedRoute()
app.use(((error, _req, res, _next) => {
  res.status(500).json({ error: String(error) });
}) satisfies RouterErrorMiddlewareHandler);
const { proxy, close } = await serve(app);

const secureFetch = encryptedFetch(
  createEncryptor({ publicKeys: keys.publicKey }),
);
/** The `code` of a refusal. */
const codeOf = async (response: Response): Promise<unknown> =>
  ((await response.json()) as { code?: unknown }).code;

try {
  /* ---------------------------------------------------------------- */
  step("An error of your own is encrypted");

  const invalid = await secureFetch(
    `${proxy.url}/api/payments`,
    json({ card: "42" }),
  );
  checkEqual(
    "a validation error: 400, encrypted",
    [invalid.status, invalid.encrypted],
    [400, true],
  );
  check(
    "the page reads why",
    (await invalid.text()).includes("marker-of-a-reason"),
  );
  const broken = await secureFetch(`${proxy.url}/api/broken`, json({}));
  checkEqual(
    "what an error handler answers: 500, encrypted",
    [broken.status, broken.encrypted],
    [500, true],
  );
  check(
    "the page reads it",
    (await broken.text()).includes("marker-of-a-crash"),
  );
  check("the proxy read neither", !proxy.saw("marker-of-a"));

  /* ---------------------------------------------------------------- */
  step("A refusal of encryptedRoute() is plain, with a code");

  const card = { card: "4242 4242 4242 4242" };
  const plain = await fetch(`${proxy.url}/api/payments`, json(card));
  checkEqual(
    "a request that is not encrypted",
    [plain.status, await codeOf(plain)],
    [415, "ENCRYPTION_REQUIRED"],
  );

  const otherKey = encryptedFetch(
    createEncryptor({
      publicKeys: generateEncryptionKeys({ id: "staging" }).publicKey,
    }),
  );
  const unknown = await otherKey(`${proxy.url}/api/payments`, json(card));
  checkEqual("with a key the server does not have", unknown.status, 422);
  checkEqual("not encrypted: it could not be", unknown.encrypted, false);
  checkEqual("its code", await codeOf(unknown), "UNKNOWN_KEY");

  // Somebody on the way sends a copy to another route.
  const elsewhere = encryptedFetch(
    createEncryptor({ publicKeys: keys.publicKey }),
    {
      fetch: (request) =>
        fetch(new Request(`${proxy.url}/api/broken`, request)),
    },
  );
  const moved = await elsewhere(`${proxy.url}/api/payments`, json(card));
  checkEqual(
    "a request that was sent to another route",
    [moved.status, await codeOf(moved)],
    [400, "WRONG_ROUTE"],
  );

  /* ---------------------------------------------------------------- */
  step("A success in plain text is refused by the page");

  const refused = await checkRejects(
    "a route without encryptedRoute()",
    () => secureFetch(`${proxy.url}/forgotten`, json(card)),
    { name: "PlaintextReplyError" },
  );
  show("the error", refused?.message);

  /* ---------------------------------------------------------------- */
  step("A reply that was changed on the way");

  /** A page behind somebody who changes the last byte of each reply. */
  const tampered = encryptedFetch(
    createEncryptor({ publicKeys: keys.publicKey }),
    {
      fetch: async (request) => {
        const reply = await fetch(request);
        const bytes = await reply.bytes();
        bytes[bytes.length - 1] ^= 1;
        return new Response(bytes, reply);
      },
    },
  );
  await checkRejects(
    "does not open",
    async () =>
      (await tampered(`${proxy.url}/api/payments`, json(card))).json(),
    { name: "DecryptionError", code: "DECRYPTION_FAILED" },
  );
} finally {
  await close();
}

summary();
