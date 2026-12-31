/**
 * What the templates say to the people and agents who read a new app: no
 * citation of the plans this package was built from, no attribution of the
 * code to a tool, and the lint rules of the bunnery repository itself.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Glob } from "bun";
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { PLAN_CITATION } from "../../../scripts/docsCheck";

const TEMPLATES = resolve(import.meta.dir, "../templates");
const REPO = resolve(import.meta.dir, "../../..");

/** Lines that credit a tool with writing the code. */
const ATTRIBUTION =
  /co-authored-by|generated (?:with|by) claude|claude\.ai\/code|🤖/i;

/** Every template file's path and text. */
const files = [...new Glob("**/*").scanSync({ cwd: TEMPLATES, dot: true })].map(
  (path) => ({
    path,
    text: readFileSync(join(TEMPLATES, path), "utf8"),
  }),
);

/** The lines of `text` matching `pattern`. */
const hits = (text: string, pattern: RegExp) =>
  text.split("\n").filter((line) => pattern.test(line));

describe("the templates", () => {
  it("exist", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("cite no plan", () => {
    expect(
      files.flatMap(({ path, text }) =>
        hits(text, PLAN_CITATION).map((line) => `${path}: ${line}`),
      ),
    ).toEqual([]);
  });

  it("credit no tool with the code", () => {
    expect(
      files.flatMap(({ path, text }) =>
        hits(text, ATTRIBUTION).map((line) => `${path}: ${line}`),
      ),
    ).toEqual([]);
  });

  // The scaffolder copies the templates' bytes, and an app's own checks
  // (`bun fmt --check`, `bun-client generate --check`) refuse CRLF: a
  // template checked out with CRLF (core.autocrlf on Windows, without the
  // repository's .gitattributes) would ship broken apps.
  it("are stored with LF line endings", () => {
    expect(
      files.filter(({ text }) => text.includes("\r")).map(({ path }) => path),
    ).toEqual([]);
  });

  it("negative control: a planted citation and a planted credit are found", () => {
    expect(hits("see plan §6.4", PLAN_CITATION)).toHaveLength(1);
    expect(hits("Co-Authored-By: someone", ATTRIBUTION)).toHaveLength(1);
    expect(
      hits("the bunnery plugin for Claude Code", ATTRIBUTION),
    ).toHaveLength(0);
  });

  it("lint with the repository's own rules, less its JavaScript plugin's, and refuse `any` and casts", async () => {
    // A rule's setting: its level, or its level and options.
    const Bunfig = z.object({
      default: z.object({
        lint: z.object({ rules: z.record(z.string(), z.json()) }),
      }),
    });
    const root = Bunfig.parse(
      await import(join(REPO, "bunfig.toml"), { with: { type: "toml" } }),
    ).default;
    const app = Bunfig.parse(
      await import(join(TEMPLATES, "shared/bunfig"), {
        with: { type: "toml" },
      }),
    ).default;
    const ours = Object.fromEntries(
      Object.entries(root.lint.rules).filter(
        ([rule]) => !rule.startsWith("regexp/"),
      ),
    );
    // A generated app is held to more than the repository: no `any`, and no
    // `x as T` (a const assertion, `as const`, still passes).
    expect(app.lint.rules).toEqual({
      ...ours,
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "never" },
      ],
    });
  });
});
