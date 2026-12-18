/**
 * better-auth's routes encrypted: `mountAuth`'s `before` with
 * @bunnery/encryption's `encryptedRoute()` on a @bunnery/common adapter. An
 * encrypted sign-in signs in and sets the session; a plain one is refused
 * with `415 ENCRYPTION_REQUIRED` and no cookie; a copy of a sign-in is
 * refused with `409 REPLAYED`. better-auth's OpenAPI document, marked with
 * `markEncrypted()`, gives `bun-client generate`'s manifest `encrypted: true`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";
import { BunHttpAdapter, ConfigError, createTestLogger } from "@bunnery/common";
import { generateRoutes } from "@bunnery/client/codegen";
import {
  encryptedRoute,
  markEncrypted,
  memoryReplayStore,
} from "@bunnery/encryption/http";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { openAPI } from "better-auth/plugins";
import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { mountAuth, requireSession } from "../lib";
import { browserOn, decryptorOf } from "./encryption";
import { makePlainAuth, nextEmail, PASSWORD, warningsIn } from "./helpers";

// better-auth's scrypt hashing is CPU-bound: see mount.test.ts.
setDefaultTimeout(30_000);

/** An adapter with better-auth behind `before`, a guarded `/me`, and a browser. */
function host(before?: Parameters<typeof mountAuth>[2]) {
  const { logger, events } = createTestLogger();
  const auth = makePlainAuth();
  const app = new BunHttpAdapter(0, { logger });
  mountAuth(app, auth, before);
  app.get("/me", requireSession(auth), (req: BunRequest, res: BunResponse) => {
    res.json({ email: (req as { user?: { email?: string } }).user?.email });
  });
  return { app, auth, events, browser: browserOn(app) };
}

describe("mountAuth's before: encryptedRoute() ahead of better-auth", () => {
  it("signs in encrypted and sets the session; a plain sign-in is refused (415) with no cookie; a copy is refused (409)", async () => {
    const decryptor = decryptorOf();
    const { app, browser } = host({
      before: [
        encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
      ],
    });
    const email = nextEmail();
    const up = await browser.secure("POST", "/api/auth/sign-up/email", {
      email,
      password: PASSWORD,
      name: "Ada",
    });
    expect([up.status, up.encrypted]).toEqual([200, true]);
    browser.jar.clear();

    const signIn = await browser.secure("POST", "/api/auth/sign-in/email", {
      email,
      password: PASSWORD,
    });
    expect([signIn.status, signIn.encrypted]).toEqual([200, true]);
    expect((signIn.json.user as { email: string }).email).toBe(email);
    expect(signIn.setCookies.join("\n")).toContain(
      "better-auth.session_token=",
    );
    // The session works on a plain route of the app, and on better-auth's own.
    const me = await app.fetch("/me", {
      headers: { cookie: browser.cookie() },
    });
    expect(await me.json()).toEqual({ email });
    const session = await browser.secure("GET", "/api/auth/get-session");
    expect([session.status, session.encrypted]).toEqual([200, true]);
    expect((session.json.user as { email: string }).email).toBe(email);

    const plain = await browserOn(app).plain(
      "POST",
      "/api/auth/sign-in/email",
      {
        email,
        password: PASSWORD,
      },
    );
    expect([plain.status, plain.json.code]).toEqual([
      415,
      "ENCRYPTION_REQUIRED",
    ]);
    expect(plain.setCookies).toEqual([]);

    const signInRequest = browser.sent.find((request) =>
      request.url.endsWith("/sign-in/email"),
    )!;
    const copy = await browserOn(app).again(signInRequest);
    expect([copy.status, copy.json.code]).toEqual([409, "REPLAYED"]);
    expect(copy.setCookies).toEqual([]);
  });

  it("negative control: without before, the plain sign-in signs in", async () => {
    const { browser } = host();
    const email = nextEmail();
    await browser.plain("POST", "/api/auth/sign-up/email", {
      email,
      password: PASSWORD,
      name: "Ada",
    });
    const signIn = await browser.plain("POST", "/api/auth/sign-in/email", {
      email,
      password: PASSWORD,
    });
    expect(signIn.status).toBe(200);
    expect(signIn.setCookies.join("\n")).toContain(
      "better-auth.session_token=",
    );
  });

  it("negative control: without a replay store, a copy of the sign-in signs in again", async () => {
    const { browser, app } = host({ before: [encryptedRoute(decryptorOf())] });
    const email = nextEmail();
    await browser.secure("POST", "/api/auth/sign-up/email", {
      email,
      password: PASSWORD,
      name: "Ada",
    });
    await browser.secure("POST", "/api/auth/sign-in/email", {
      email,
      password: PASSWORD,
    });
    const copy = await browserOn(app).again(browser.sent.at(-1)!);
    expect(copy.status).toBe(200);
  });

  it("runs the handlers in their order on the base path only, and one that answers stops better-auth", async () => {
    const calls: string[] = [];
    const step =
      (name: string) =>
      (req: BunRequest, res: BunResponse, next: NextFunction) => {
        calls.push(`${name} ${req.path}`);
        if (req.path.endsWith("/stop")) res.status(418).json({ by: name });
        else next();
      };
    const { app } = host({ before: [step("one"), step("two")], warn: false });
    const answered = await app.fetch("/api/auth/ok");
    expect(answered.status).toBe(200);
    expect(await answered.json()).toEqual({ ok: true });
    const stopped = await app.fetch("/api/auth/stop");
    expect([stopped.status, await stopped.json()]).toEqual([
      418,
      { by: "one" },
    ]);
    await app.fetch("/me");
    expect(calls).toEqual([
      "one /api/auth/ok",
      "two /api/auth/ok",
      "one /api/auth/stop",
    ]);
  });

  it("refuses a before that is not an array of functions, before mounting anything", () => {
    for (const before of ["encryptedRoute", [() => {}, 42], {}] as unknown[]) {
      const { logger, events } = createTestLogger();
      const app = new BunHttpAdapter(0, { logger });
      expect(() =>
        mountAuth(app, makePlainAuth(), {
          before: before as never,
        }),
      ).toThrow(
        new ConfigError(
          "mountAuth(): before must be an array of middleware functions",
        ),
      );
      expect(warningsIn(events)).toEqual([]);
    }
  });
});

/** The manifest `bun-client generate` writes for `openapi`, imported as an app does. */
async function manifestOf(
  openapi: object,
): Promise<Record<string, { encrypted?: boolean }>> {
  const { code } = generateRoutes(openapi as Record<string, unknown>);
  const folder = mkdtempSync(join(tmpdir(), "bunnery-auth-encrypted-"));
  try {
    const file = join(folder, "auth.gen.ts");
    await Bun.write(file, code);
    return (
      (await import(file)) as {
        manifest: Record<string, { encrypted?: boolean }>;
      }
    ).manifest;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe("markEncrypted() on better-auth's OpenAPI document", () => {
  /** better-auth's document, from its open-api plugin. */
  async function document() {
    const auth = betterAuth({
      baseURL: "http://localhost",
      secret: "x".repeat(40),
      database: memoryAdapter({}),
      emailAndPassword: { enabled: true },
      logger: { disabled: true },
      plugins: [openAPI()],
    });
    return await auth.api.generateOpenAPISchema();
  }

  it("gives every route encrypted: true in bun-client generate's manifest", async () => {
    const manifest = await manifestOf(markEncrypted(await document()));
    const keys = Object.keys(manifest);
    expect(keys).toContain("POST /sign-in/email");
    expect(keys).toContain("POST /change-password");
    expect(keys.filter((key) => manifest[key]?.encrypted !== true)).toEqual([]);
  });

  it("with paths, those routes alone; unmarked, none (negative control)", async () => {
    const doc = await document();
    const manifest = await manifestOf(
      markEncrypted(doc, {
        paths: ["/sign-in/email", "POST /change-password"],
      }),
    );
    expect(
      Object.keys(manifest)
        .filter((key) => manifest[key]?.encrypted === true)
        .sort(),
    ).toEqual(["POST /change-password", "POST /sign-in/email"]);
    const plain = await manifestOf(doc);
    expect(
      Object.keys(plain).filter((key) => plain[key]?.encrypted === true),
    ).toEqual([]);
  });
});
