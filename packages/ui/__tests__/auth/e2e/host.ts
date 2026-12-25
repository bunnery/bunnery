/**
 * The sign-in pages' end-to-end host: a REAL better-auth on
 * `bunSqlAdapter` over a SQLite file, mounted with `mountAuth` beside
 * `authUi()` on a @bunnery/common adapter bound to a free port. Every e-mail
 * better-auth sends (verification, reset) lands in a mail sink the test
 * reads, with the link it carries.
 *
 * The Chrome half (views at 390, 768 and 1440 px, reduced motion on and off)
 * drives these pages through `Bun.WebView`; this file is only the server, so
 * a test without Chrome can still sign someone up over HTTP.
 */
import type { BetterAuthOptions } from "better-auth";
import type { AuthUi, AuthUiOptions } from "../../../lib/auth/types";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountAuth } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { BunHttpAdapter, getPort, noopLogger } from "@bunnery/common";
import { betterAuth } from "better-auth";
import { createAuthUi } from "../../../lib/auth/authUi";

/** One e-mail better-auth sent. */
export interface SentMail {
  /** What it is for. */
  kind: "verify-email" | "reset-password" | "magic-link" | "sign-in-code";
  /** Who it went to. */
  to: string;
  /** The link it carries. */
  url: string;
  /** The token in it. */
  token: string;
}

/** A running host. */
export interface AuthHost {
  /** `http://127.0.0.1:<port>`, or `http://localhost:<port>` with `hostname: "localhost"`. */
  origin: string;
  /** The pages, as `authUi()` made them. */
  ui: AuthUi;
  /** The better-auth instance. */
  auth: ReturnType<typeof makeAuth>;
  /** Every e-mail sent so far, oldest first. */
  mail: SentMail[];
  /** Resolves with the next e-mail of `kind` to `to` (one already sent counts), or rejects after `ms`. */
  nextMail: (
    kind: SentMail["kind"],
    to: string,
    ms?: number,
  ) => Promise<SentMail>;
  /** Stops the server and removes the database. */
  close: () => Promise<void>;
}

/** Options of {@link startAuthHost}. */
export interface AuthHostOptions {
  /** More of better-auth's options, over the host's. */
  auth?: Partial<BetterAuthOptions>;
  /** Plugins made with the host's mail sink, for those that send e-mail (a sign-in link, a code). */
  plugins?: (send: (mail: SentMail) => void) => BetterAuthOptions["plugins"];
  /** More of `authUi()`'s options. */
  ui?: Omit<Partial<AuthUiOptions>, "auth">;
  /**
   * The host name the origin is written with: `127.0.0.1` by default, or
   * `localhost`, which a passkey needs (WebAuthn refuses an IP address as
   * the relying party). The server listens on 127.0.0.1 either way.
   */
  hostname?: "127.0.0.1" | "localhost";
  /** The test's own routes (fixture pages), registered before the host's catch-all page. */
  routes?: (app: BunHttpAdapter) => void;
}

/** The host's better-auth: e-mail and password with verification and reset, the sink as its mailer. */
function makeAuth(
  database: ReturnType<typeof bunSqlAdapter>,
  origin: string,
  send: (mail: SentMail) => void,
  extra: Partial<BetterAuthOptions>,
) {
  return betterAuth({
    baseURL: origin,
    secret: "e2e-secret-not-a-real-secret-0123456789",
    database,
    logger: { disabled: true },
    rateLimit: { enabled: false },
    onAPIError: { throw: false, errorURL: "/auth/error" },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: async ({ user, url, token }) => {
        send({ kind: "reset-password", to: user.email, url, token });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url, token }) => {
        send({ kind: "verify-email", to: user.email, url, token });
      },
    },
    ...extra,
  });
}

/** Starts a host on a free port. */
export async function startAuthHost(
  options: AuthHostOptions = {},
): Promise<AuthHost> {
  const dir = mkdtempSync(join(tmpdir(), "bun-ui-auth-e2e-"));
  const database = bunSqlAdapter({
    url: join(dir, "auth.sqlite"),
    adapter: "sqlite",
    syncSchema: true,
  });
  // better-auth reads its base URL once, so the port is chosen first.
  const port = await getPort();
  const origin = `http://${options.hostname ?? "127.0.0.1"}:${port}`;
  const mail: SentMail[] = [];
  const waiting = new Set<(mail: SentMail) => void>();
  const auth = makeAuth(
    database,
    origin,
    (sent) => {
      mail.push(sent);
      for (const wake of waiting) wake(sent);
    },
    options.plugins === undefined
      ? (options.auth ?? {})
      : {
          ...options.auth,
          plugins: [
            ...(options.auth?.plugins ?? []),
            ...(options.plugins((sent) => {
              mail.push(sent);
              for (const wake of waiting) wake(sent);
            }) ?? []),
          ],
        },
  );
  const app = new BunHttpAdapter();
  app.setLogger(noopLogger);
  const ui = createAuthUi({
    auth,
    logger: noopLogger,
    dev: true,
    ...options.ui,
  });
  app.use(ui.basePath, ui.router);
  mountAuth(app, auth, { warn: false });
  options.routes?.(app);
  // The app's own pages, where the sign-in pages send people (`afterSignIn`,
  // a return address): a page that says where it is, so a browser lands on
  // a real page rather than its own error page.
  app.get("/{*rest}", (req, res) => {
    res
      .type("html")
      .send(
        `<!doctype html><meta charset="utf-8"><title>Landed</title><main><h1>Landed at ${encodeURI(req.path)}</h1></main>`,
      );
  });
  await app.listen(port);

  const nextMail = (kind: SentMail["kind"], to: string, ms = 5000) =>
    new Promise<SentMail>((resolve, reject) => {
      const match = (sent: SentMail) => sent.kind === kind && sent.to === to;
      const found = mail.find(match);
      if (found !== undefined) {
        resolve(found);
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wake = (sent: SentMail) => {
        if (!match(sent)) return;
        clearTimeout(timer);
        waiting.delete(wake);
        resolve(sent);
      };
      timer = setTimeout(() => {
        waiting.delete(wake);
        reject(new Error(`no ${kind} e-mail to ${to} within ${ms} ms`));
      }, ms);
      waiting.add(wake);
    });

  return {
    origin,
    ui,
    auth,
    mail,
    nextMail,
    close: async () => {
      await app.close();
      await database.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
