/**
 * The typed client's route map (`app/auth/api/routes.gen.ts`) matches the API it
 * was generated from: `bun-client generate --check` over the document
 * `scripts/auth/routes-openapi.ts` builds from @bunnery/jobs as it is now, the same
 * command as `bun run check:client`. A @bunnery/jobs change to a route, a schema
 * or an error code makes the committed map stale, and this fails until
 * `bun run gen:client` is run and its output committed.
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runCli } from "@bunnery/client/codegen";
import { describe, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dir, "../../..");
const MAP = join(ROOT, "app/auth/api/routes.gen.ts");

/** Runs `bun-client generate --check` for `out`, returning its exit code and what it wrote. */
async function check(out: string): Promise<{ code: number; output: string }> {
  let output = "";
  const code = await runCli(
    [
      "generate",
      "--module",
      "scripts/auth/routes-openapi.ts",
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

describe("the typed client's route map", () => {
  it("is what better-auth's document generates today", async () => {
    const { code, output } = await check(MAP);
    expect(output).toContain("is up to date");
    expect(code).toBe(0);
  });

  it("is refused when stale (the negative control)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bun-ui-auth-routes-gen-"));
    try {
      // The committed map with one route's statuses changed, as a map
      // generated before a better-auth change would be.
      const stale = (await readFile(MAP, "utf8")).replace(
        'operationId: "signInEmail",\n    statuses: [200, 400, 401, 403, 404, 429, 500],',
        'operationId: "signInEmail",\n    statuses: [200, 400],',
      );
      expect(stale).not.toBe(await readFile(MAP, "utf8"));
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
