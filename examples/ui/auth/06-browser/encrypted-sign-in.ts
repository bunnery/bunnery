/**
 * The sign-in pages served with `encryption`, in headless Chrome: better-auth
 * behind `encryptedRoute()` of `@bunnery/encryption/http`, and `authUi()`
 * given the decryptor's public key. A person signs up, opens the
 * confirmation link from the e-mail, and signs in; every call the pages
 * made crossed the wire encrypted, and the password is in none of them.
 * Skips visibly without Chrome.
 *
 * ```bash
 * bun 06-browser/encrypted-sign-in.ts
 * ```
 *
 * - **`encryption: { publicKeys }`** makes the pages encrypt every call to
 *   better-auth, and open every answer. They load `@bunnery/encryption` at
 *   their first call.
 * - **The routes a browser opens from a link** (the confirmation e-mail's
 *   here) are left out of the `encryptedRoute()`: a link cannot be
 *   encrypted. Negative control: over the whole base path, the same link is
 *   refused with `415`.
 * - **Negative control**: the same pages served without `encryption` send
 *   the password in plain text, and the encrypted route refuses it; the
 *   page says the sign-in service accepts encrypted requests only.
 */
import type { RouterHandler } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { fill, press, until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("The sign-in pages, encrypted");

const chromePath = chromeOrSkip();
const PASSWORD = "a long enough passphrase, 7d2f";
const EMAIL = "ada@example.com";
const SEALED_TYPE = "application/vnd.bunnery.encrypted";

/** One request better-auth was sent, as it arrived. */
interface Arrived {
  /** The path and query. */
  url: string;
  /** Whether it carried an encrypted message, in its body or its header. */
  sealed: boolean;
  /** Its body, as text. */
  body: string;
  /** What the server answered. */
  status: number | null;
}

/** The routes a browser opens from a link: an e-mail's, a provider's redirect. */
const OPENED_BY_LINK =
  /^\/api\/auth\/(?:verify-email|reset-password\/|magic-link\/verify|callback\/|oauth2\/callback\/)/;

/**
 * An app on a port of its own: better-auth behind `encryptedRoute()` (all of
 * its base path, or all but the routes opened by a link), the pages with
 * `encryption` at `/auth` and without it at `/plain-auth`.
 */
async function host(scoped: boolean) {
  const { privateKey, publicKey } = generateEncryptionKeys();
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  await app.listen(0, "127.0.0.1");
  const origin = `http://127.0.0.1:${app.server!.port}`;
  const links: string[] = [];
  const auth = betterAuth({
    baseURL: origin,
    secret: "examples-only-secret-change-me-0123456789",
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
    emailAndPassword: { enabled: true, requireEmailVerification: true },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: ({ url }) => {
        links.push(url);
        return Promise.resolve();
      },
    },
    rateLimit: { enabled: false },
    logger: { disabled: true },
  });
  // What reached better-auth, before encryptedRoute() opened it.
  const arrived: Arrived[] = [];
  const record: RouterHandler = async (req, res, next) => {
    await req.ready();
    const entry: Arrived = {
      url: req.originalUrl,
      sealed:
        (req.get("content-type") ?? "").startsWith(SEALED_TYPE) ||
        req.get("x-bunnery-encryption") !== null,
      body: await req.webRequest().text(),
      status: null,
    };
    arrived.push(entry);
    res.addResponseTransform(
      {
        transform: (response) => {
          entry.status = response.status;
          return response;
        },
      },
      { errors: true },
    );
    next();
  };
  const sealed = encryptedRoute(createDecryptor({ keys: privateKey }), {
    replay: { store: memoryReplayStore() },
  });
  mountAuth(app, auth, {
    warn: false,
    before: [
      record,
      scoped
        ? (req, res, next) =>
            OPENED_BY_LINK.test(req.path) ? next() : sealed(req, res, next)
        : sealed,
    ],
  });
  for (const [basePath, encryption] of [
    ["/auth", { publicKeys: publicKey }],
    ["/plain-auth", undefined],
  ] as const) {
    const ui = authUi({
      auth,
      basePath,
      afterSignIn: "/app",
      dev: true,
      logger: noopLogger,
      ...(encryption === undefined ? {} : { encryption }),
    });
    app.use(ui.basePath, ui.router);
  }
  app.get("/app", (_req, res) =>
    res.type("html").send("<h1>Welcome to the app</h1>"),
  );
  return { app, origin, links, arrived };
}

const site = await host(true);
const unscoped = await host(false);
const pageConsole: string[] = [];
const shutdown = async () => {
  await site.app.close();
  await unscoped.app.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** Resolves true once the page shows `words`, false after 15 s. */
const shows = (words: string) =>
  until(view, `document.body.textContent.includes(${JSON.stringify(words)})`);

/** Resolves true once the page is at `path`, false after 15 s (polled from here: the page navigates). */
async function landsOn(path: string): Promise<boolean> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const at = await view
      .evaluate<string>(`location.pathname`)
      .catch(() => undefined);
    if (at === path) return true;
    await Bun.sleep(100);
  }
  return false;
}

/** Opens `path` on the site and waits for its password field. */
async function openForm(path: string) {
  await view.navigate(`${site.origin}${path}`);
  await until(view, `document.querySelector('input[type="password"]')`);
}

try {
  /* ---------------------------------------------------------------- */
  step("Sign up through the encrypted pages");

  await openForm("/auth/sign-up");
  await fill(view, 'input[name="name"]', "Ada Lovelace");
  await fill(view, 'input[name="email"]', EMAIL);
  await fill(view, 'input[name="password"]', PASSWORD);
  await press(view, "form", "Create account");
  check(
    "the page asks to confirm the address",
    await shows(`Check ${EMAIL} for a link to finish signing up.`),
    pageConsole.slice(-5),
  );

  /* ---------------------------------------------------------------- */
  step("Open the e-mail's link: a link, so it is left out of the encryption");

  const link = site.links.at(-1)!;
  show("the confirmation link", new URL(link).pathname);
  await view.navigate(link);
  check(
    "the address is confirmed",
    await shows("Your e-mail address is confirmed."),
    await view.evaluate(`document.body.textContent.slice(0, 300)`),
  );

  /* ---------------------------------------------------------------- */
  step("Sign in through the encrypted pages");

  await openForm("/auth/sign-in");
  await fill(view, 'input[type="email"]', EMAIL);
  await fill(view, 'input[type="password"]', PASSWORD);
  await press(view, "form", "Sign in");
  check("the sign-in lands on afterSignIn", await landsOn("/app"), {
    at: await view.evaluate(`location.href`),
    console: pageConsole.slice(-5),
  });

  /* ---------------------------------------------------------------- */
  step("What crossed the wire");

  const calls = site.arrived.filter((entry) => !OPENED_BY_LINK.test(entry.url));
  show(
    "the pages' calls to better-auth",
    calls.map((entry) => `${entry.url.split("?")[0]} ${entry.status}`),
  );
  check(
    "the pages called sign-up and sign-in",
    ["/api/auth/sign-up/email", "/api/auth/sign-in/email"].every((path) =>
      calls.some((entry) => entry.url === path),
    ),
    calls.map((entry) => entry.url),
  );
  checkEqual(
    "every call was encrypted",
    calls.filter((entry) => !entry.sealed).map((entry) => entry.url),
    [],
  );
  checkEqual(
    "the password is in none of them",
    calls
      .filter((entry) => entry.body.includes(PASSWORD))
      .map((entry) => entry.url),
    [],
  );
  checkEqual(
    "and none was refused",
    calls.filter((entry) => entry.status !== 200).map((entry) => entry.url),
    [],
  );

  /* ---------------------------------------------------------------- */
  step("Negative control: the same pages without encryption");

  const before = site.arrived.length;
  await openForm("/plain-auth/sign-in");
  await fill(view, 'input[type="email"]', EMAIL);
  await fill(view, 'input[type="password"]', PASSWORD);
  await press(view, "form", "Sign in");
  check(
    "the plain sign-in reached the server",
    await (async () => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const sent = site.arrived
          .slice(before)
          .find((entry) => entry.url === "/api/auth/sign-in/email");
        if (sent?.status != null) return true;
        await Bun.sleep(50);
      }
      return false;
    })(),
  );
  const plain = site.arrived
    .slice(before)
    .find((entry) => entry.url === "/api/auth/sign-in/email")!;
  checkEqual(
    "it was plain, with the password readable, and refused",
    [plain.sealed, plain.body.includes(PASSWORD), plain.status],
    [false, true, 415],
  );
  check(
    "and the page says why, in words",
    await shows(
      "The sign-in service accepts encrypted requests only, and this page isn't set up to send them. Contact the app's support.",
    ),
    await view.evaluate(`document.body.textContent.slice(0, 400)`),
  );

  /* ---------------------------------------------------------------- */
  step("Negative control: encryptedRoute() over the whole base path");

  const signUp = await unscoped.app.fetch("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: unscoped.origin },
    body: JSON.stringify({ name: "Ada", email: EMAIL, password: PASSWORD }),
  });
  checkEqual("a plain sign-up is refused there too", signUp.status, 415);
  // A link like the e-mail's, opened as the browser opens it.
  const opened = await fetch(link.replace(site.origin, unscoped.origin), {
    redirect: "manual",
  });
  checkEqual(
    "the e-mail's link is refused, since a link cannot be encrypted",
    opened.status,
    415,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
