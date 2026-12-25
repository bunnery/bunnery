/**
 * Encrypted sign-ins under @bunnery/security's login defences: where the
 * `encryptedRoute()` goes, what goes wrong when it is in `mountAuth`'s
 * `before` instead (the `sealed-sign-in` warning), and a rate limit in
 * `before` ahead of the decryption. Run through the adapter's `fetch()`.
 *
 * ```bash
 * bun 04-security/encrypted-sign-in.ts
 * ```
 *
 * - **Right**: `app.use("/api/auth", encryptedRoute(...))` before
 *   `installSecurity()`. `identify` reads the opened body, so a limit per
 *   attempted account counts encrypted sign-ins.
 * - **Wrong**: the `encryptedRoute()` in `before`, after the route stage.
 *   `identify` finds a sealed body and no username, the per-account limit
 *   never counts, and @bunnery/auth warns `sealed-sign-in`, once.
 * - **`before` with a limit first**: a flood is refused before it costs a
 *   decryption.
 */
import type { BunRequest } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import {
  BunHttpAdapter,
  createTestLogger,
  noopLogger,
  throttle,
} from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { ORIGIN, PASSWORD, sharedOptions } from "../shared/auth";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Encrypted sign-ins under @bunnery/security");

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });
const encryptor = createEncryptor({ publicKeys: keys.publicKey });

/** An app whose sign-ins are encrypted, with the `encryptedRoute()` placed by `where`. */
async function host(where: "before-security" | "in-before") {
  const { logger, events } = createTestLogger();
  const auth = betterAuth({
    ...sharedOptions(
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    ),
    rateLimit: { enabled: false },
  });
  const signIn = authSignInProfiles(auth);
  const security = createSecurity<BunRequest>({
    policy: {
      internal: false,
      limits: [
        {
          id: "per-account",
          limit: 2,
          window: "1m",
          key: ["username"],
          profile: "login",
        },
      ],
    },
    secret: "a-secret-for-the-example-of-32-bytes-or-more",
    logger: noopLogger,
    identify: async (req) => await signIn.identify(req),
  });
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  const sealed = encryptedRoute(decryptor);
  if (where === "before-security") app.use("/api/auth", sealed);
  await installSecurity(app, security, { logger: noopLogger });
  app.use(signIn.router);
  mountAuth(app, auth, {
    logger,
    ...(where === "in-before" ? { before: [sealed] } : {}),
  });
  await auth.api.signUpEmail({
    body: { email: "ada@example.com", password: PASSWORD, name: "Ada" },
  });
  const send = encryptedFetch(encryptor, {
    fetch: async (request) => await app.fetch(request),
  });
  const signInAs = async (password: string) =>
    (
      await send(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ email: "ada@example.com", password }),
      })
    ).status;
  return { signInAs, events };
}

/* ------------------------------------------------------------------ */
step("encryptedRoute() before installSecurity(): the account is counted");

const right = await host("before-security");
const rightStatuses = [
  await right.signInAs("wrong"),
  await right.signInAs("wrong"),
  await right.signInAs(PASSWORD),
];
show("statuses", rightStatuses);
checkEqual(
  "two failures, then the per-account limit: 429",
  rightStatuses,
  [401, 401, 429],
);
checkEqual(
  "no warning",
  right.events.filter((event) => event.fields?.warning === "sealed-sign-in")
    .length,
  0,
);

/* ------------------------------------------------------------------ */
step("encryptedRoute() in before: the body is still sealed for identify");

const wrong = await host("in-before");
const wrongStatuses = [
  await wrong.signInAs("wrong"),
  await wrong.signInAs("wrong"),
  await wrong.signInAs("wrong"),
];
show("statuses", wrongStatuses);
checkEqual(
  "the per-account limit never counts",
  wrongStatuses,
  [401, 401, 401],
);
checkEqual(
  "sealed-sign-in, warned once",
  wrong.events.filter((event) => event.fields?.warning === "sealed-sign-in")
    .length,
  1,
);

/* ------------------------------------------------------------------ */
step("before: a limit ahead of the decryption");

let opened = 0;
const auth = betterAuth({
  ...sharedOptions(
    memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  ),
  rateLimit: { enabled: false },
});

const app = new BunHttpAdapter(0, { logger: noopLogger });
mountAuth(app, auth, {
  logger: noopLogger,
  before: [
    throttle({ limit: 2, window: "1m", key: () => "every-client" }),
    (_req, _res, next) => {
      opened += 1;
      next();
    },
    encryptedRoute(decryptor),
  ],
});
const send = encryptedFetch(encryptor, {
  fetch: async (request) => await app.fetch(request),
});
const flood: number[] = [];
for (let i = 0; i < 4; i++) {
  const response = await send(`${ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ email: "ada@example.com", password: "wrong" }),
  }).catch((error: { status?: number }) => ({ status: error.status ?? 0 }));
  flood.push(response.status);
}
show("statuses", flood);
checkEqual("the third and fourth refused 429", flood.slice(2), [429, 429]);
checkEqual("only two reached the decryption", opened, 2);

summary();
