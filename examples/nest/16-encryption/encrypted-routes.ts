/**
 * Encrypted requests in a Nest app: `EncryptionModule` holds the private keys,
 * and `@Encrypted()` goes on a method or on a controller. Handlers, pipes and
 * interceptors see ordinary requests. Each step is asserted.
 *
 * ```bash
 * bun 16-encryption/encrypted-routes.ts   # from examples/nest
 * ```
 *
 * - The client is `encryptedFetch()` of `@bunnery/encryption`, or the typed
 *   client (`generated-client.ts`).
 * - Once a request is opened, every answer to it is encrypted: the handler's,
 *   `@Validate`'s 400, an exception's. What is refused before that is plain
 *   JSON with a `code`, and no exception filter sees it.
 * - The module's `replay` is the default of every `@Encrypted()`, so a copied
 *   request is refused here too.
 * - Run it from `examples/nest`: Bun reads the decorator options from the
 *   working directory's `tsconfig.json` (oven-sh/bun#28605).
 */
import type { Payment, Receipt } from "./modules/payments/payments.dto";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { keys, serveApp } from "./helpers/api";

title("Encrypted requests in a Nest app");

const { proxy, close } = await serveApp();
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const secureFetch = encryptedFetch(encryptor);

/** The options of a `fetch` that pays with `card`, signed in to `ada`. */
const payment = (card: string): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", "x-account": "ada" },
  body: JSON.stringify({ account: "ada", card } satisfies Payment),
});

try {
  /* ---------------------------------------------------------------- */
  step("The same payment, plain and encrypted");

  const plain = await fetch(
    `${proxy.url}/payments/plain`,
    payment("marker card 4242"),
  );
  checkEqual("plain: the handler answers", await plain.json(), {
    id: "1",
    last4: "4242",
  });
  check("the proxy read the card", proxy.saw("marker card"));
  proxy.clear();

  const paid = await secureFetch(
    `${proxy.url}/payments`,
    payment("marker card 4242"),
  );
  checkEqual("encrypted: Nest's 201", paid.status, 201);
  const receipt = (await paid.json()) as Receipt;
  checkEqual("and the same answer", receipt, { id: "2", last4: "4242" });
  check("the proxy did not read the card", !proxy.saw("marker card"));
  check("nor the answer", !proxy.saw("last4"));

  const copy = await proxy.resend();
  checkEqual(
    "a copy of it is refused",
    [copy.status, ((await copy.json()) as { code: string }).code],
    [409, "REPLAYED"],
  );

  const read = await secureFetch(`${proxy.url}/payments/${receipt.id}`);
  checkEqual("a GET is answered encrypted", await read.json(), receipt);

  /* ---------------------------------------------------------------- */
  step("Errors");

  const invalid = await secureFetch(`${proxy.url}/payments`, payment("42"));
  checkEqual(
    "@Validate's 400 is encrypted",
    [invalid.status, invalid.encrypted],
    [400, true],
  );
  check(
    "the page reads why",
    (await invalid.text()).includes("at least 12 characters"),
  );
  const missing = await secureFetch(`${proxy.url}/payments/99`);
  checkEqual(
    "so is an exception's answer",
    [missing.status, missing.encrypted],
    [404, true],
  );
  check(
    "the proxy read neither",
    !proxy.saw("at least 12") && !proxy.saw("No such payment"),
  );

  const unencrypted = await fetch(
    `${proxy.url}/payments`,
    payment("4242 4242 4242"),
  );
  checkEqual(
    "a request in plain text is refused",
    [unencrypted.status, ((await unencrypted.json()) as { code: string }).code],
    [415, "ENCRYPTION_REQUIRED"],
  );

  /* ---------------------------------------------------------------- */
  step("One value in a plain body: @InjectDecryptor()");

  const sealed = await encryptor.encrypt("marker card 4242", {
    purpose: "card",
  });
  proxy.clear();
  const one = await fetch(`${proxy.url}/payments/card`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ card: sealed }),
  });
  checkEqual("the service opens it", await one.json(), { length: 16 });
  check("the proxy does not", !proxy.saw("marker card"));

  /* ---------------------------------------------------------------- */
  step("The public key, for a page that loads it");

  const answer = await fetch(`${proxy.url}/encryption-keys`);
  const { publicKeys } = (await answer.json()) as { publicKeys: string[] };
  checkEqual("publicKeysPath answers it", publicKeys, [keys.publicKey]);
  show("the key", `${publicKeys[0]?.slice(0, 32)}…`);
} finally {
  await close();
}

summary();
