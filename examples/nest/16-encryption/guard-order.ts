/**
 * Guards around `@Encrypted()`, which is a guard itself. Among the decorators
 * of one method the nearest to it runs first, so their order says what each
 * guard can see.
 *
 * ```bash
 * bun 16-encryption/guard-order.ts   # from examples/nest
 * ```
 *
 * ```ts
 * @Post()
 * @UseGuards(OwnAccountGuard) // 3. reads the opened body; its refusal is encrypted
 * @Encrypted()                // 2. opens the request
 * @UseGuards(SignedInGuard)   // 1. nothing is opened for a stranger
 * pay() {}
 * ```
 *
 * - **Opening a request costs the server work.** So who is there, and a rate
 *   limit, come first: below `@Encrypted()`, or as a global guard.
 * - A guard that runs first sees the encrypted body, and its refusal is in
 *   plain text. The headers and the cookies are readable to it, as they are to
 *   everyone on the way.
 * - **Headers can be changed on the way, the body cannot.** Somebody can put
 *   his own cookie on your visitor's request. So send the account in the body
 *   too, and compare the two: that is `OwnAccountGuard`.
 */
import type { Payment } from "./modules/payments/payments.dto";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { keys, serveApp } from "./helpers/api";
import { PaymentsService } from "./modules/payments/payments.service";

title("The order of guards");

const { app, proxy, close } = await serveApp();
const payments = app.get(PaymentsService);
const secureFetch = encryptedFetch(
  createEncryptor({ publicKeys: keys.publicKey }),
);

/** Pays from `account`'s page, with the header of `signedInTo`. */
const pay = (account: string, signedInTo?: string) =>
  secureFetch(`${proxy.url}/payments`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(signedInTo === undefined ? {} : { "x-account": signedInTo }),
    },
    body: JSON.stringify({
      account,
      card: "4242 4242 4242",
    } satisfies Payment),
  });

try {
  step("1. A stranger is refused before anything is opened");
  const stranger = await pay("ada");
  checkEqual(
    "a 401 in plain text",
    [stranger.status, stranger.encrypted],
    [401, false],
  );
  checkEqual("and no request was opened", payments.opened(), 0);

  step("2. A visitor who is signed in");
  const ada = await pay("ada", "ada");
  checkEqual("the payment is made", [ada.status, ada.encrypted], [201, true]);
  checkEqual("one request was opened", payments.opened(), 1);

  step("3. A request whose header was changed on the way");
  const mallory = await pay("ada", "mallory");
  checkEqual(
    "a 403, encrypted: the request was opened",
    [mallory.status, mallory.encrypted],
    [403, true],
  );
  check(
    "the page reads why",
    (await mallory.text()).includes("signed in to another account"),
  );
  check("the proxy does not", !proxy.saw("another account"));
} finally {
  await close();
}

summary();
