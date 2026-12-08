/**
 * The route map the `./client` tests are typed by (`routes.gen.ts`) matches
 * the better-auth it was generated from: `bun-client generate --check` over
 * the document `scripts/client/routes-openapi.ts` builds, the same command as
 * `bun run check:client`. A better-auth upgrade that changes a route, a
 * schema or a status makes the map stale, and this fails until
 * `bun run gen:client` is run and its output committed.
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runCli } from "@kingsleyweb/bun-client/codegen";
import { describe, expect, it, setDefaultTimeout } from "bun:test";

// Building the document starts a better-auth instance: seconds on a loaded machine.
setDefaultTimeout(30_000);

const ROOT = resolve(import.meta.dir, "../..");
const MAP = join(ROOT, "__tests__/client/routes.gen.ts");

/** Runs `bun-client generate --check` for `out`: its exit code and what it printed. */
async function check(out: string): Promise<{ code: number; output: string }> {
  let output = "";
  const code = await runCli(
    [
      "generate",
      "--module",
      "scripts/client/routes-openapi.ts",
      "--out",
      out,
      "--check",
    ],
    {
      cwd: ROOT,
      stdout: (text) => {
        output += text;
      },
      stderr: (text) => {
        output += text;
      },
    },
  );
  return { code, output };
}

describe("the ./client tests' route map", () => {
  it("is what better-auth's document generates today", async () => {
    const { code, output } = await check(MAP);
    expect(output).toContain("is up to date");
    expect(code).toBe(0);
  });

  it("is refused when stale (the negative control)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bun-auth-routes-gen-"));
    try {
      // The map with one route's body changed, as a map generated before a
      // better-auth change would be.
      const current = await readFile(MAP, "utf8");
      const stale = current.replace(
        "/** Password of the user */\n      password: string;",
        "/** Password of the user */\n      password?: string;",
      );
      expect(stale).not.toBe(current);
      const out = join(dir, "routes.gen.ts");
      await writeFile(out, stale);
      const { code, output } = await check(out);
      expect(output).toContain("is stale");
      expect(code).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
