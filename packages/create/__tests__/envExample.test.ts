/**
 * `.env.example` and `.env`, for every option set: each key once, each with
 * its four-line block, no value that is or looks like a secret, and the
 * keys `src/env.ts` reads exactly the keys documented.
 */
import type { EnvSection } from "../lib/envFile";
import { describe, expect, it } from "bun:test";
import { compose } from "../lib/compose";
import { renderEnv, renderEnvExample } from "../lib/envFile";
import { resolveSelection } from "../lib/selection";
import { OPTION_SETS } from "../scripts/sets";

const OPTIONS = { name: "app", version: "1.0.0", agentRules: true, env: true };

/** The keys of an env file, live or commented out, in order. */
function keysOf(file: string): string[] {
  return [...file.matchAll(/^[\t ]*(?:#[\t ]*)?([A-Z][A-Z0-9_]*)=/gm)].map(
    (m) => m[1] ?? "",
  );
}

/** Each key's value, as written. */
function valuesOf(file: string): Map<string, string> {
  return new Map(
    [...file.matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)].map((m) => [
      m[1] ?? "",
      m[2] ?? "",
    ]),
  );
}

/** The problems of an env file: duplicate keys, a key without its block, a secret's value. */
function problems(file: string, secrets: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const keys = keysOf(file);
  for (const key of new Set(keys)) {
    if (keys.filter((one) => one === key).length > 1)
      found.push(`${key}: duplicate`);
  }
  const lines = file.split("\n");
  lines.forEach((line, index) => {
    const key = /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1];
    if (!key) return;
    const block = lines.slice(Math.max(0, index - 4), index);
    if (
      !/^# (?:Required|Optional)/.test(block[1] ?? "") ||
      !(block[2] ?? "").startsWith("# Values: ") ||
      !(block[3] ?? "").startsWith("# Example: ") ||
      !(block[0] ?? "").startsWith("# ")
    ) {
      found.push(`${key}: no comment block`);
    }
  });
  for (const [key, value] of valuesOf(file)) {
    const secretName = /SECRET|TOKEN|PASSWORD|_KEY$|KEYS?_/.test(key);
    const credentialUrl = /:\/\/[^/\s:@]+:[^/\s@]+@/.test(value);
    if (value !== "" && (secrets.has(key) || secretName || credentialUrl)) {
      found.push(`${key}: a secret's value is written`);
    }
    if (/sk_(?:test|live)_|-----BEGIN/.test(value))
      found.push(`${key}: a key-shaped value`);
  }
  return found;
}

/** The keys `src/env.ts`'s schema reads. */
function keysRead(envTs: string): string[] {
  const schema = envTs.slice(envTs.indexOf("const Env = z.object({"));
  const body = schema.slice(0, schema.indexOf("\n});"));
  return [...body.matchAll(/^\s+([A-Z][A-Z0-9_]*):/gm)].map((m) => m[1] ?? "");
}

describe("every option set's env files", () => {
  for (const set of OPTION_SETS) {
    const composition = compose(resolveSelection(set), OPTIONS);
    const file = (path: string) =>
      composition.files.find((one) => one.path === path)?.content ?? "";
    const secrets = new Set(
      composition.env.flatMap((section) =>
        section.keys.filter((key) => key.secret).map((key) => key.name),
      ),
    );

    it(`${set.key}: .env.example documents each key once, with no value`, () => {
      const example = file(".env.example");
      expect(problems(example, secrets)).toEqual([]);
      expect(
        [...valuesOf(example).values()].every((value) => value === ""),
      ).toBe(true);
    });

    it(`${set.key}: .env has the same keys, defaults filled in, secrets empty`, () => {
      const local = file(".env");
      expect(keysOf(local)).toEqual(keysOf(file(".env.example")));
      expect(problems(local, secrets)).toEqual([]);
      expect(valuesOf(local).get("PORT")).toBe("3000");
    });

    it(`${set.key}: src/env.ts reads exactly the documented keys`, () => {
      expect(keysRead(file("src/env.ts")).sort()).toEqual(
        keysOf(file(".env.example")).sort(),
      );
    });
  }
});

describe("negative controls", () => {
  const section = (keys: EnvSection["keys"]): EnvSection[] => [
    { title: "T", keys },
  ];
  const key = {
    name: "PORT",
    description: "The port.",
    requirement: { kind: "optional", default: "3000" },
    values: "0 to 65535",
    example: "3000",
  } as const;

  it("a duplicate key is found", () => {
    expect(
      problems(renderEnvExample(section([key, key])), new Set()),
    ).toContain("PORT: duplicate");
  });

  it("a commented copy of a key is a duplicate too", () => {
    expect(
      problems(`${renderEnvExample(section([key]))}# PORT=4000\n`, new Set()),
    ).toContain("PORT: duplicate");
  });

  it("a key without its block is found", () => {
    expect(problems("LONE=\n", new Set())).toEqual(["LONE: no comment block"]);
  });

  it("a secret's value is found, by its flag, its name, a key's shape or credentials in a URL", () => {
    const secret = { ...key, name: "SIGNING", secret: true, local: "x" };
    expect(
      problems(renderEnv(section([secret])), new Set(["SIGNING"])),
    ).toEqual([]);
    expect(
      problems(
        "# a\n# Required\n# Values: v\n# Example: e\nSIGNING=planted\n",
        new Set(["SIGNING"]),
      ),
    ).toEqual(["SIGNING: a secret's value is written"]);
    expect(
      problems(
        "# a\n# Required\n# Values: v\n# Example: e\nAPI_TOKEN=abc\n",
        new Set(),
      ),
    ).toEqual(["API_TOKEN: a secret's value is written"]);
    expect(
      problems(
        "# a\n# Required\n# Values: v\n# Example: e\nSTRIPE=sk_test_planted\n",
        new Set(),
      ),
    ).toEqual(["STRIPE: a key-shaped value"]);
    expect(
      problems(
        "# a\n# Required\n# Values: v\n# Example: e\nDB=postgres://u:p@host/db\n",
        new Set(),
      ),
    ).toEqual(["DB: a secret's value is written"]);
  });

  it("a key the schema reads but the example lacks is found", () => {
    const envTs =
      "const Env = z.object({\n  PORT: z.string(),\n  UNDOCUMENTED: z.string(),\n});\n";
    expect(keysRead(envTs)).toEqual(["PORT", "UNDOCUMENTED"]);
    expect(keysRead(envTs).sort()).not.toEqual(
      keysOf(renderEnvExample(section([key]))),
    );
  });
});
