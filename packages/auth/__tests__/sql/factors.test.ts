/**
 * `sessionFactors()`'s column through `bunSqlAdapter` on every engine (plan
 * §8.2, evidence E18): an app whose tables were made without the plugin
 * adds it, `syncSchema` adds the one column, and a sign-in's factors (one, and
 * two) are stored and read back as an array, which `sessionStepUp` reads.
 */
import type { BetterAuthOptions } from "better-auth";
import type { BunSqlAdapter } from "../../lib/sql";
import type { Engine } from "./helpers";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Buffer } from "node:buffer";
import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import { sessionFactors } from "../../lib/security";
import { bunSqlAdapter } from "../../lib/sql";
import {
  createdTables,
  dropTables,
  forEachEngine,
  openClient,
  runPrefix,
} from "./helpers";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";

/** better-auth on `database`, with two-factor and, when asked, sessionFactors(). */
function makeAuth(database: BetterAuthOptions["database"], factors: boolean) {
  return betterAuth({
    baseURL: BASE,
    secret: "bun-auth-sql-adapter-tests-secret-0123456789",
    emailAndPassword: { enabled: true },
    plugins: [twoFactor(), ...(factors ? [sessionFactors()] : [])],
    logger: { disabled: true },
    rateLimit: { enabled: false },
    database,
  });
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) for an `otpauth://` URI's secret. */
function totp(uri: string): string {
  const secret = new URL(uri).searchParams.get("secret") ?? "";
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/=+$/, "").toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(
    6,
    "0",
  );
}

await forEachEngine(async (engine: Engine, client) => {
  await client.close();

  describe(`sessionFactors on ${engine.name}`, () => {
    const prefix = runPrefix();
    const file = join(tmpdir(), `${prefix}factors.sqlite`);
    let adapter: BunSqlAdapter;
    const created: string[] = [];

    beforeAll(async () => {
      adapter = bunSqlAdapter({
        url: engine.name === "sqlite" ? file : engine.url!,
        adapter: engine.name,
        prefix,
      });
      // The app's tables, made before the plugin was added.
      created.push(
        ...createdTables(
          await adapter.syncSchema(makeAuth(adapter, false).options),
        ),
      );
    });

    afterAll(async () => {
      await adapter.close();
      if (engine.name === "sqlite") {
        for (const suffix of ["", "-wal", "-shm"]) {
          await rm(`${file}${suffix}`, { force: true });
        }
        return;
      }
      const cleanup = openClient(engine);
      await dropTables(engine.name, cleanup, created);
      await cleanup.close();
    });

    // One test: the sign-ins need the column the sync adds, and bun test
    // --randomize shuffles the tests in a file.
    test("adding the plugin adds one column to the session table, a second sync plans nothing, and a sign-in's factors (password, then password and totp) are stored and read back", async () => {
      const options = makeAuth(adapter, true).options;
      const plan = await adapter.syncSchema(options, { dryRun: true });
      expect(
        plan.map((change) => [
          change.kind,
          change.table.slice(prefix.length),
          change.target,
        ]),
      ).toEqual([["add-column", "session", "authFactors"]]);
      await adapter.syncSchema(options);
      expect(await adapter.syncSchema(options, { dryRun: true })).toEqual([]);

      const auth = makeAuth(adapter, true);
      const post = (path: string, body: unknown, cookie = "") =>
        auth.handler(
          new Request(`${BASE}/api/auth${path}`, {
            method: "POST",
            headers: {
              origin: BASE,
              "content-type": "application/json",
              cookie,
            },
            body: JSON.stringify(body),
          }),
        );
      const cookieOf = (response: Response) =>
        response.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .filter((pair) => !pair.endsWith("="))
          .join("; ");
      const factorsOf = async (cookie: string) => {
        const found = await auth.api.getSession({
          headers: new Headers({ cookie }),
          query: { disableCookieCache: true },
        });
        return (found?.session as { authFactors?: unknown } | undefined)
          ?.authFactors;
      };
      const email = `${prefix}ada@example.com`;
      const signUp = await post("/sign-up/email", {
        email,
        password: PASSWORD,
        name: "Ada",
      });
      expect(signUp.status).toBe(200);
      let cookie = cookieOf(signUp);
      expect(await factorsOf(cookie)).toEqual(["password"]);

      const enabled = (await (
        await post("/two-factor/enable", { password: PASSWORD }, cookie)
      ).json()) as { totpURI: string };
      const turnedOn = await post(
        "/two-factor/verify-totp",
        { code: totp(enabled.totpURI) },
        cookie,
      );
      expect(turnedOn.status).toBe(200);
      const signIn = await post("/sign-in/email", {
        email,
        password: PASSWORD,
      });
      cookie = cookieOf(signIn);
      const verified = await post(
        "/two-factor/verify-totp",
        { code: totp(enabled.totpURI) },
        cookie,
      );
      expect(verified.status).toBe(200);
      expect(await factorsOf(cookieOf(verified))).toEqual(["password", "totp"]);
    });
  });
});
