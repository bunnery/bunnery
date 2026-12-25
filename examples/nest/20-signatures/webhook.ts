/**
 * Signed webhooks on a Nest app: a guard that verifies each request's
 * signature with @bunnery/signatures and accepts each one once.
 *
 * ```bash
 * bun 20-signatures/webhook.ts   # from examples/nest
 * ```
 *
 * - The guard (`modules/webhooks/webhooks.guard.ts`) reads the request as
 *   @bunnery/common holds it: `req.buffer` for the body's bytes,
 *   `req.headersObj` for its fields and `req.originalUrl` after the public
 *   origin, since behind a proxy the URL the app sees is not the one the
 *   partner signed.
 * - A refusal is a `401` with the signature's `code` (`signature-digest`,
 *   `signature-unknown-key`, …), and a copy of an accepted request is
 *   `signature-replay`.
 * - The keys are a registry read on each request: a key deleted there is
 *   refused at once, with no restart.
 * - The partner's side is `signRequest()`, as it would run in their code.
 */
import { createPublicKey } from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/nest";
import { signRequest } from "@bunnery/signatures";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import {
  PARTNER_KEY_ID,
  PUBLIC_ORIGIN,
} from "./modules/webhooks/webhooks.constants";
import { WebhooksModule } from "./modules/webhooks/webhooks.module";
import { WebhookKeys } from "./modules/webhooks/webhooks.service";
import "reflect-metadata";

title("signed webhooks on a Nest app");

@Module({ imports: [WebhooksModule] })
class AppModule {}

const adapter = new BunHttpAdapter(0);
const app = await NestFactory.create(AppModule, adapter, { logger: false });
await app.init();

// The partner's key pair; the app registers the public half.
const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const registry = app.get(WebhookKeys);
registry.keys.set(
  PARTNER_KEY_ID,
  createPublicKey({
    key: (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey,
    format: "jwk",
  }),
);

/** A payment event the partner signs for the public URL. */
const signed = (amount: number) =>
  signRequest(
    new Request(`${PUBLIC_ORIGIN}/webhooks/payments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "payment.settled", amount }),
    }),
    { alg: "ed25519", key: keys.privateKey, keyId: PARTNER_KEY_ID },
  );

/**
 * Delivers `request` as the proxy forwards it, to the app's internal address;
 * `body` replaces its body, as a change on the way would.
 */
async function deliver(request: Request, body?: string) {
  const res = await adapter.fetch(
    new Request(request.url.replace(PUBLIC_ORIGIN, "http://10.0.0.5:3000"), {
      method: request.method,
      headers: request.headers,
      body: body ?? (await request.clone().arrayBuffer()),
    }),
  );
  const answer = (await res.json()) as Record<string, unknown>;
  return { status: res.status, code: answer.code, answer };
}

try {
  /* ---------------------------------------------------------------- */
  step("a signed event: accepted once");
  const event = await signed(1250);
  const first = await deliver(event);
  show("the answer", first);
  checkEqual(
    "accepted, from the partner's key",
    [first.status, first.answer],
    [200, { accepted: true, from: PARTNER_KEY_ID, amount: 1250 }],
  );
  const again = await deliver(event);
  checkEqual(
    "the same request again",
    [again.status, again.code],
    [401, "signature-replay"],
  );

  /* ---------------------------------------------------------------- */
  step("what the guard refuses");
  const changed = await deliver(
    await signed(1250),
    JSON.stringify({ event: "payment.settled", amount: 999_999 }),
  );
  checkEqual(
    "the body changed on the way",
    [changed.status, changed.code],
    [401, "signature-digest"],
  );
  const unsigned = await deliver(
    new Request(`${PUBLIC_ORIGIN}/webhooks/payments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "payment.settled", amount: 5 }),
    }),
  );
  checkEqual(
    "no signature",
    [unsigned.status, unsigned.code],
    [401, "signature-missing"],
  );
  const pending = await signed(300);
  registry.keys.delete(PARTNER_KEY_ID);
  const revoked = await deliver(pending);
  checkEqual(
    "the key deleted from the registry: refused at once",
    [revoked.status, revoked.code],
    [401, "signature-unknown-key"],
  );
} finally {
  await app.close();
}

summary();
