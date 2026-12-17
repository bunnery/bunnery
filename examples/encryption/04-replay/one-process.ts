/**
 * A request that was sent before. Somebody who copies an encrypted request
 * cannot read it, and can send it again: a second payment. The option
 * `replay` of `encryptedRoute()` refuses the copy.
 *
 * ```bash
 * bun 04-replay/one-process.ts
 * ```
 *
 * - Each request has a random id and the time it was encrypted, both sealed.
 *   The server accepts one for `windowMs` (5 minutes by default) and remembers
 *   its id for as long.
 * - `memoryReplayStore()` is for one process. For several, or to remember
 *   across a restart, see `several-processes.ts`.
 * - **It is a check on copies, not on people.** A second click is a new
 *   request with an id of its own. Put an idempotency key in the body for
 *   that, as the last part shows.
 * - Anyone who has the public key can add ids, and the server works to open
 *   each request: put a rate limit before `encryptedRoute()`.
 */
import { validate } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { z } from "zod";
import { createApp, decryptor, json, keys, serve } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("Refusing a request that was sent before");

/** The payments that were made, by route. */
const paid: Record<"plain" | "copied" | "once" | "keyed", string[]> = {
  plain: [],
  copied: [],
  once: [],
  keyed: [],
};
const Payment = z.object({ to: z.string(), key: z.string().optional() });

const app = createApp();
app.post("/plain", validate({ body: Payment }), (req, res) => {
  res.json({ payments: paid.plain.push(req.body.to) });
});
app.post(
  "/copied",
  encryptedRoute(decryptor), // no `replay`
  validate({ body: Payment }),
  (req, res) => void res.json({ payments: paid.copied.push(req.body.to) }),
);
app.post(
  "/once",
  encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
  validate({ body: Payment }),
  (req, res) => void res.json({ payments: paid.once.push(req.body.to) }),
);
app.post(
  "/short",
  encryptedRoute(decryptor, {
    replay: { store: memoryReplayStore(), windowMs: 50 },
  }),
  (_req, res) => void res.json({ ok: true }),
);

/** The payments that were handled, by the key the page gave them. */
const handled = new Map<string, number>();
app.post(
  "/keyed",
  encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
  validate({ body: Payment.required() }),
  (req, res) => {
    const { key, to } = req.body;
    if (!handled.has(key)) handled.set(key, paid.keyed.push(to));
    res.json({ payments: handled.get(key) });
  },
);
const { proxy, close } = await serve(app);
const secureFetch = encryptedFetch(
  createEncryptor({ publicKeys: keys.publicKey }),
);
/** The `code` of a refusal. */
const codeOf = async (response: Response): Promise<unknown> =>
  ((await response.json()) as { code?: unknown }).code;

try {
  /* ---------------------------------------------------------------- */
  step("Without it, a copy is a second payment");

  await fetch(`${proxy.url}/plain`, json({ to: "marker-ada" }));
  check("plain: the proxy reads who is paid", proxy.saw("marker-ada"));
  proxy.clear();

  await secureFetch(`${proxy.url}/copied`, json({ to: "marker-ada" }));
  check("encrypted: it does not", !proxy.saw("marker-ada"));
  checkEqual("but it can send it again", (await proxy.resend()).status, 200);
  checkEqual("and Ada is paid twice", paid.copied, [
    "marker-ada",
    "marker-ada",
  ]);

  /* ---------------------------------------------------------------- */
  step("With replay, the copy is refused");

  const first = await secureFetch(`${proxy.url}/once`, json({ to: "ada" }));
  checkEqual("the request itself", first.status, 200);
  const copy = await proxy.resend();
  checkEqual(
    "its copy: a 409",
    [copy.status, await codeOf(copy)],
    [409, "REPLAYED"],
  );
  checkEqual("Ada is paid once", paid.once, ["ada"]);

  /* ---------------------------------------------------------------- */
  step("A request that is too old to tell");

  await secureFetch(`${proxy.url}/short`, json({}));
  await Bun.sleep(60); // past this route's windowMs, 50
  const late = await proxy.resend();
  checkEqual(
    "is refused as well",
    [late.status, await codeOf(late)],
    [400, "EXPIRED"],
  );

  /* ---------------------------------------------------------------- */
  step("A second click is another request");

  await secureFetch(`${proxy.url}/once`, json({ to: "ada" }));
  checkEqual("replay lets it through", paid.once.length, 2);

  // The page makes one key for each payment, and sends it with every attempt.
  const payment = { to: "ada", key: crypto.randomUUID() };
  for (const attempt of ["first", "second"]) {
    const answer = await secureFetch(`${proxy.url}/keyed`, json(payment));
    checkEqual(
      `with a key of its own, the ${attempt} click`,
      await answer.json(),
      {
        payments: 1,
      },
    );
  }
  checkEqual("pays once", paid.keyed, ["ada"]);
} finally {
  await close();
}

summary();
