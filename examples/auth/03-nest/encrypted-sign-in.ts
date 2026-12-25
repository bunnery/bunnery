/**
 * Encrypted sign-ins on a Nest app: `AuthModule.forRoot({ auth, encrypted:
 * true })` puts `encryptedRoute()` on better-auth's base path with the
 * decryptor of the app's `EncryptionModule`, and `before` runs a limit ahead
 * of it. Each step is asserted.
 *
 * ```bash
 * bun 03-nest/encrypted-sign-in.ts
 * ```
 *
 * - `@Encrypted()` cannot reach better-auth's routes: they are answered
 *   before Nest's guards run. `encrypted` is how they get it.
 * - A plain request is `415 ENCRYPTION_REQUIRED`, a copy `409 REPLAYED`,
 *   neither with a cookie; an encrypted sign-up answers encrypted and sets
 *   the session cookie.
 * - `before` runs first: a request it refuses costs no decryption.
 * - `forRootAsync()` can inject `DECRYPTOR` and put an `encryptedRoute()` of
 *   its own in `before`.
 * - `encrypted: true` with no `EncryptionModule` stops the app at start-up.
 */
import type { Decryptor } from "@bunnery/encryption/server";
import type { DynamicModule } from "@nestjs/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { BunHttpAdapter } from "@bunnery/nest";
import { DECRYPTOR } from "@bunnery/nest/encryption";
import { NestFactory } from "@nestjs/core";
import { makeAuth, ORIGIN, PASSWORD } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { SealedModule } from "./modules/sealed/sealed.module";
import { requestLimit } from "./modules/sealed/sealed.service";
import "reflect-metadata";

title("Encrypted sign-ins with AuthModule");

/** The key pair of this run. A real one is made once, with `bunx @bunnery/encryption keygen`. */
const keys = generateEncryptionKeys({ id: "sign-in" });

/** `module` on @bunnery/nest's adapter, with no socket, and a sender that keeps each request to send it again. */
async function boot(module: DynamicModule) {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(module, adapter, { logger: false });
  await app.init();
  let again: (() => Promise<Response>) | undefined;
  return {
    app,
    adapter,
    /** `fetch` that encrypts for the app's public key, through the adapter. */
    sealed: encryptedFetch(createEncryptor({ publicKeys: keys.publicKey }), {
      fetch: async (request) => {
        // The copy a listener on the way would keep: the same bytes, sent
        // again. Its headers are copied now, before the request is served.
        const { url, method } = request;
        const headers = new Headers(request.headers);
        const body = await request.clone().arrayBuffer();
        again = async () =>
          await adapter.fetch(new Request(url, { method, headers, body }));
        return await adapter.fetch(request);
      },
    }),
    /** Sends the last encrypted request once more, as a copy would be. */
    resend: async () => await again!(),
    /** How many requests and values the app's keys have opened. */
    opened: () =>
      app
        .get<Decryptor>(DECRYPTOR)
        .stats()
        .reduce((sum, key) => sum + key.opened, 0),
  };
}

/** A JSON `POST` from the origin better-auth trusts. */
const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { origin: ORIGIN, "content-type": "application/json" },
  body: JSON.stringify(body),
});

const ada = { email: "ada@example.com", password: PASSWORD, name: "Ada" };

/* ------------------------------------------------------------------ */
step("encrypted: true, with the app's EncryptionModule");

const limit = requestLimit(5);
const site = await boot(
  SealedModule.forRoot({
    auth: makeAuth(),
    keys: keys.privateKey,
    before: [limit.handler],
  }),
);
try {
  const up = await site.sealed(`${ORIGIN}/api/auth/sign-up/email`, post(ada));
  checkEqual(
    "an encrypted sign-up: 200, answered encrypted",
    [up.status, up.encrypted],
    [200, true],
  );
  check(
    "and the session cookie is set",
    up.headers
      .getSetCookie()
      .some((line) => line.startsWith("better-auth.session_token=")),
    up.headers.getSetCookie(),
  );
  const copy = await site.resend();
  checkEqual(
    "a copy of it: 409 REPLAYED, with no cookie",
    [
      copy.status,
      ((await copy.json()) as { code: string }).code,
      copy.headers.getSetCookie().length,
    ],
    [409, "REPLAYED", 0],
  );
  const plain = await site.adapter.fetch(
    `${ORIGIN}/api/auth/sign-in/email`,
    post({ email: ada.email, password: PASSWORD }),
  );
  checkEqual(
    "a plain sign-in: 415 ENCRYPTION_REQUIRED, with no cookie",
    [
      plain.status,
      ((await plain.json()) as { code: string }).code,
      plain.headers.getSetCookie().length,
    ],
    [415, "ENCRYPTION_REQUIRED", 0],
  );
  const signedIn = await site.sealed(
    `${ORIGIN}/api/auth/sign-in/email`,
    post({ email: ada.email, password: PASSWORD }),
  );
  checkEqual("an encrypted sign-in: 200", signedIn.status, 200);

  /* ---------------------------------------------------------------- */
  step("before: the limit runs ahead of the decryption");

  const openedBefore = site.opened();
  await site.sealed(
    `${ORIGIN}/api/auth/sign-in/email`,
    post({ email: ada.email, password: PASSWORD }),
  );
  const limited = await site.sealed(
    `${ORIGIN}/api/auth/sign-in/email`,
    post({ email: ada.email, password: PASSWORD }),
  );
  checkEqual("past the limit: its 429", limited.status, 429);
  checkEqual(
    "the refused request was never opened",
    site.opened() - openedBefore,
    1,
  );
  checkEqual("the limit saw every request", limit.seen(), 6);
} finally {
  await site.app.close();
}

/* ------------------------------------------------------------------ */
step("forRootAsync(): DECRYPTOR injected, an encryptedRoute() in before");

const asyncLimit = requestLimit(100);
const asyncSite = await boot(
  SealedModule.forRootAsync({
    auth: makeAuth(),
    keys: keys.privateKey,
    before: [asyncLimit.handler],
  }),
);
try {
  const up = await asyncSite.sealed(
    `${ORIGIN}/api/auth/sign-up/email`,
    post(ada),
  );
  checkEqual(
    "an encrypted sign-up through the app's own encryptedRoute()",
    [up.status, up.encrypted],
    [200, true],
  );
  const plain = await asyncSite.adapter.fetch(
    `${ORIGIN}/api/auth/sign-in/email`,
    post({ email: ada.email, password: PASSWORD }),
  );
  checkEqual("a plain one: 415", plain.status, 415);
  checkEqual(
    "its replay store refuses a copy",
    (await asyncSite.resend()).status,
    409,
  );
} finally {
  await asyncSite.app.close();
}

/* ------------------------------------------------------------------ */
step("encrypted: true without an EncryptionModule");

let refusal: unknown;
try {
  const app = await NestFactory.create(
    SealedModule.withoutKeys({ auth: makeAuth() }),
    new BunHttpAdapter(0),
    { logger: false, abortOnError: false },
  );
  await app.init();
  await app.close();
} catch (error) {
  refusal = error;
}
checkEqual(
  "the app does not start: a ConfigError",
  refusal instanceof Error ? refusal.name : String(refusal),
  "ConfigError",
);
check(
  "naming EncryptionModule",
  refusal instanceof Error && refusal.message.includes("EncryptionModule"),
  refusal instanceof Error ? refusal.message : refusal,
);

summary();
