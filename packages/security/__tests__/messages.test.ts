/**
 * What the package says to its users never cites the plan it was built
 * from (#1010): its thrown and logged messages, the policy's JSON Schema
 * descriptions, the management API's OpenAPI summaries and schema
 * descriptions, and the conformance kits' test names. "layers.md L9",
 * "control-plane.md §3.3" or "PR-AN" mean nothing to a reader who has only
 * the published package; a pointer to the README's section does. Comments
 * may cite them: the scan reads the code with comments stripped, and covers
 * all of `lib/`, so a new string anywhere is caught.
 */
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { createSecurityApi } from "../lib/control";
import { memoryStore } from "../lib/store";
import { SECURITY_POLICY_JSON_SCHEMA } from "../lib/policy/jsonSchema";

const LIB = new URL("../lib/", import.meta.url).pathname;

/**
 * A section sign, a parenthesised requirement number such as "(R21)", a PR
 * name such as "PR-AN", or a Markdown file's name such as "layers.md" (the
 * plan's documents; the published package ships none it could point at).
 */
const PLAN_REFERENCE = /§|\(R\d+\b|\bR\d+\)|\bPR-[A-Z0-9]+\b|\b[\w-]+\.md\b/;

const transpiler = new Bun.Transpiler({ loader: "ts" });

/** The lines of `source`, comments stripped, that cite the plan. */
function planReferences(source: string): string[] {
  return transpiler
    .transformSync(source)
    .split("\n")
    .filter((line) => PLAN_REFERENCE.test(line))
    .map((line) => line.trim());
}

describe("user-facing strings (#1010)", () => {
  test("the scan finds a reference in a string and ignores one in a comment (negative control)", () => {
    const source = [
      "// a comment may cite layers.md L9 and control-plane.md §3.3",
      "/** so may JSDoc (PR-AN, storage.md §3.1) */",
      'export const limit = { description: "a rate limit (layers.md L9)" };',
      'export const kit = (): string => "signed bundles (storage.md §3.1)";',
      "export const group = (): string => `one point per service (PR-AN)`;",
      'export const ok = (): string => "see the README\'s Rate limits section";',
    ].join("\n");
    expect(planReferences(source)).toHaveLength(3);
  });

  test("no module in lib/ ships a plan reference", async () => {
    const found: string[] = [];
    for await (const file of new Glob("**/*.ts").scan(LIB)) {
      const source = await Bun.file(LIB + file).text();
      for (const line of planReferences(source)) {
        found.push(`${file}: ${line}`);
      }
    }
    expect(found).toEqual([]);
  });

  test("the policy's JSON Schema, as published, cites none", () => {
    const text = JSON.stringify(SECURITY_POLICY_JSON_SCHEMA);
    expect(text).not.toMatch(PLAN_REFERENCE);
    // and still points the reader somewhere useful
    expect(text).toContain(
      "see the @bunnery/security README's Rate limits section",
    );
  });

  test("the management API's OpenAPI document, every part on, cites none", async () => {
    const passwordHash = await Bun.password.hash("unused", {
      algorithm: "argon2id",
      memoryCost: 4096,
      timeCost: 1,
    });
    const api = createSecurityApi({
      store: memoryStore(),
      authenticate: () => ({ id: "test" }),
      owners: ["test"],
      allowWithoutStepUp: true,
      signing: {
        keyId: "sk_test",
        privateKey: generateKeyPairSync("ed25519").privateKey,
      },
      audit: {
        signing: {
          keyId: "ak_test",
          privateKey: generateKeyPairSync("ed25519").privateKey,
        },
        allowNoExternalCheckpoints: true,
      },
      bans: { secret: "messages-test-fleet-secret-0123456789" },
      agents: { allowEphemeralStore: true },
      alerts: { timers: false },
      breakGlass: {
        passwordHash,
        totpSecret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
      },
      logger: () => {},
    });
    try {
      const text = JSON.stringify(api.openapi());
      expect(text).not.toMatch(PLAN_REFERENCE);
      expect(text).toContain("as a new version, with a publish's checks");
    } finally {
      api.live.close();
      api.close();
    }
  });
});
