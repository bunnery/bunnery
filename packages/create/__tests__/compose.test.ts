/**
 * The composer and the selection: which files an option set makes, what its
 * `package.json` says, the marked places filled, and every refusal made
 * before anything is written.
 */
import type { Selection } from "../lib/selection";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import { compose, fillMarkedPlaces, installersFor } from "../lib/compose";
import { ScaffoldError } from "../lib/errors";
import { MODULE_INSTALLERS } from "../lib/installers/table";
import { MODULE_NAMES } from "../lib/modules";
import { resolveSelection, selectionKey } from "../lib/selection";

const OPTIONS = {
  name: "my-app",
  version: "9.8.7",
  agentRules: true,
  env: false,
};

const scratch = mkdtempSync(join(tmpdir(), "create-compose-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The paths `selection` makes. */
const paths = (selection: Selection, options = OPTIONS) =>
  compose(selection, options).files.map((file) => file.path);

/** The text of `path` in `selection`'s app. */
const text = (selection: Selection, path: string) =>
  compose(selection, OPTIONS).files.find((file) => file.path === path)
    ?.content ?? "";

/** What `run` throws, as an `Error` (a thrown value that is not one is wrapped), or `undefined`. */
function thrown<Result>(run: () => Result): Error | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
  return undefined;
}

/** The `ScaffoldError` `run` throws; anything else fails the test. */
function refusalOf<Result>(run: () => Result): ScaffoldError {
  const error = thrown(run);
  if (error instanceof ScaffoldError) return error;
  throw new Error(
    `expected a ScaffoldError, got ${error === undefined ? "nothing" : error.message}`,
  );
}

describe("the selection", () => {
  it("defaults to the common base with security", () => {
    expect(resolveSelection({})).toEqual({
      base: "common",
      modules: [],
      core: ["security"],
      implied: [],
    });
  });

  it("puts the modules in the table's order, once each, and brings sql with auth", () => {
    const selection = resolveSelection({
      modules: ["ui", "auth", "jobs", "jobs"],
    });
    expect(selection.modules).toEqual(["jobs", "sql", "auth", "ui"]);
    expect(selection.implied).toEqual([{ module: "sql", by: "auth" }]);
    // Asked for as well, sql is not reported as implied.
    expect(resolveSelection({ modules: ["auth", "sql"] }).implied).toEqual([]);
  });

  it("refuses an unknown base, module or core part, naming the choices", () => {
    for (const input of [
      { base: "express" },
      { modules: ["queue"] },
      { without: ["common"] },
    ]) {
      expect(refusalOf(() => resolveSelection(input)).code).toBe(
        "unknown-name",
      );
    }
    expect(
      thrown(() => resolveSelection({ modules: ["queue"] }))?.message,
    ).toBe(
      'There is no package "queue" to add. Choose from jobs, cache, sql, auth, ui, encryption, or all.',
    );
  });

  it("refuses ui without security and without jobs, naming both ways out", () => {
    const error = refusalOf(() =>
      resolveSelection({ modules: ["ui"], without: ["security"] }),
    );
    expect(error.code).toBe("refused-set");
    expect(error.message).toContain("--with jobs");
    expect(error.message).toContain("drop --without security");
    // Either way out is accepted.
    expect(resolveSelection({ modules: ["ui"] }).modules).toEqual([
      "sql",
      "auth",
      "ui",
    ]);
    expect(
      resolveSelection({ modules: ["ui", "jobs"], without: ["security"] })
        .modules,
    ).toEqual(["jobs", "sql", "auth", "ui"]);
  });

  it("brings what a brought module needs: ui brings auth, which brings sql", () => {
    expect(resolveSelection({ modules: ["ui"] }).implied).toEqual([
      { module: "auth", by: "ui" },
      { module: "sql", by: "auth" },
    ]);
    // Asked for, auth is not reported; what it brings still is.
    expect(resolveSelection({ modules: ["ui", "auth"] }).implied).toEqual([
      { module: "sql", by: "auth" },
    ]);
  });

  it("names a set by its key", () => {
    expect(selectionKey(resolveSelection({}))).toBe("common");
    expect(selectionKey(resolveSelection({ without: ["security"] }))).toBe(
      "common-without-security",
    );
    expect(selectionKey(resolveSelection({ modules: ["auth", "jobs"] }))).toBe(
      "common+jobs+sql+auth",
    );
    expect(
      selectionKey(
        resolveSelection({ base: "nest", modules: ["sql", "jobs"] }),
      ),
    ).toBe("nest+jobs+sql");
  });
});

describe("the default app", () => {
  const selection = resolveSelection({});

  it("has these files", () => {
    expect(paths(selection)).toEqual([
      ".env.example",
      ".gitattributes",
      ".gitignore",
      "AGENTS.md",
      "README.md",
      "bunfig.toml",
      "package.json",
      "src/app.ts",
      "src/client/api.gen.ts",
      "src/client/index.ts",
      "src/env.ts",
      "src/lifecycle.ts",
      "src/schemas.ts",
      "src/security.ts",
      "src/server.ts",
      "test/app.test.ts",
      "test/client.test.ts",
      "test/security.test.ts",
      "test/setup.ts",
      "tsconfig.json",
    ]);
  });

  it("has this package.json, its bunnery packages at the release's version", () => {
    const { manifest } = compose(selection, OPTIONS);
    expect(manifest).toEqual({
      name: "my-app",
      version: "0.1.0",
      private: true,
      type: "module",
      scripts: {
        dev: "bun --hot src/server.ts",
        start: "bun src/server.ts",
        test: "bun test",
        typecheck: "bun check",
        lint: "bun lint",
        format: "bun fmt",
        "format:check": "bun fmt --check",
        "gen:client":
          "BUN_OPTIONS=--preload=./test/setup.ts bun-client generate --module src/app.ts --export createApp --out src/client/api.gen.ts",
        "check:client":
          "BUN_OPTIONS=--preload=./test/setup.ts bun-client generate --module src/app.ts --export createApp --out src/client/api.gen.ts --check",
      },
      dependencies: {
        "@bunnery/client": "^9.8.7",
        "@bunnery/common": "^9.8.7",
        "@bunnery/contract": "^9.8.7",
        "@bunnery/security": "^9.8.7",
        zod: "^4.6.1",
      },
      devDependencies: { "@types/bun": "^1.5.0" },
      engines: { bun: ">=1.5.0" },
    });
    // A script named `check` would make `bun check` run itself forever.
    expect(manifest.scripts).not.toHaveProperty("check");
  });

  it("installs security first, before any route, and leaves no marked place", () => {
    const app = text(selection, "src/app.ts");
    expect(app).toContain('import { installAppSecurity } from "./security";');
    expect(app.indexOf("await installAppSecurity(app);")).toBeLessThan(
      app.indexOf("app.get("),
    );
    for (const file of compose(selection, OPTIONS).files) {
      expect({
        path: file.path,
        marked: file.content.includes("bunnery:"),
      }).toEqual({
        path: file.path,
        marked: false,
      });
    }
  });

  it("ships the client map made for it", () => {
    expect(compose(selection, OPTIONS).clientMap).toBe("shipped");
    expect(text(selection, "src/client/api.gen.ts")).toContain('"POST /login"');
  });

  it("fills the README's and AGENTS.md's names and lists", () => {
    const readme = text(selection, "README.md");
    expect(readme).toStartWith("# my-app\n");
    expect(readme).toContain("bunnery 9.8.7");
    expect(readme).toContain("| `bun run gen:client` |");
    expect(readme).toContain("- **@bunnery/security**");
    expect(readme).not.toMatch(/\{\{\w+\}\}/);
    const agents = text(selection, "AGENTS.md");
    expect(agents).toContain("- `src/security.ts`");
    expect(agents).toContain("- **Security is installed first**");
    expect(agents).not.toMatch(/\{\{\w+\}\}/);
  });

  it("writes AGENTS.md only with agent rules, and .env only when asked", () => {
    expect(paths(selection, { ...OPTIONS, agentRules: false })).not.toContain(
      "AGENTS.md",
    );
    expect(paths(selection)).not.toContain(".env");
    expect(paths(selection, { ...OPTIONS, env: true })).toContain(".env");
  });
});

describe("the app without security", () => {
  const selection = resolveSelection({ without: ["security"] });

  it("has no security file, test or dependency", () => {
    const made = paths(selection);
    expect(made).not.toContain("src/security.ts");
    expect(made).not.toContain("test/security.test.ts");
    const { manifest } = compose(selection, OPTIONS);
    expect(manifest.dependencies).not.toHaveProperty("@bunnery/security");
    expect(text(selection, "src/app.ts")).not.toContain("security");
  });

  it("has the base's own map, the one the template compiles with", async () => {
    const templates = join(import.meta.dir, "../templates");
    expect(
      await Bun.file(
        join(templates, "base-common/src/client/api.gen.ts"),
      ).text(),
    ).toBe(
      await Bun.file(
        join(templates, "client-maps/common-without-security.gen.ts"),
      ).text(),
    );
  });

  it("ships its own client map, without the login route", () => {
    expect(compose(selection, OPTIONS).clientMap).toBe("shipped");
    expect(text(selection, "src/client/api.gen.ts")).not.toContain("/login");
  });
});

describe("a module this version cannot make yet", () => {
  it("is refused, not half made", () => {
    for (const name of MODULE_NAMES) {
      const run = () => installersFor(resolveSelection({ modules: [name] }));
      // A module whose installer has landed is made, not refused.
      if (MODULE_INSTALLERS[name]) expect(thrown(run)).toBeUndefined();
      else expect(refusalOf(run).code).toBe("not-available");
    }
  });
});

describe("the modules", () => {
  /** The files `modules` add to the default app. */
  const added = (...modules: string[]) => {
    const base = new Set(paths(resolveSelection({})));
    return paths(resolveSelection({ modules })).filter(
      (path) => !base.has(path),
    );
  };

  it("jobs adds its file, test, package and setting", () => {
    const selection = resolveSelection({ modules: ["jobs"] });
    expect(added("jobs")).toEqual(["src/jobs.ts", "test/jobs.test.ts"]);
    expect(compose(selection, OPTIONS).manifest.dependencies).toHaveProperty(
      "@bunnery/jobs",
      "^9.8.7",
    );
    expect(text(selection, "src/env.ts")).toContain(
      "JOBS_URL: z.string().min(1).optional(),",
    );
    expect(text(selection, ".env.example")).toContain("# ── 2. Jobs ");
  });

  it("cache adds its file, test, package and setting", () => {
    const selection = resolveSelection({ modules: ["cache"] });
    expect(added("cache")).toEqual(["src/cache.ts", "test/cache.test.ts"]);
    expect(compose(selection, OPTIONS).manifest.dependencies).toHaveProperty(
      "@bunnery/cache",
      "^9.8.7",
    );
    expect(text(selection, ".env.example")).toContain("\nCACHE_URL=\n");
  });

  it("sql adds its file and test, and gives the tests an in-memory database", () => {
    const selection = resolveSelection({ modules: ["sql"] });
    expect(added("sql")).toEqual(["src/db.ts", "test/db.test.ts"]);
    expect(compose(selection, OPTIONS).manifest.dependencies).toHaveProperty(
      "@bunnery/sql",
      "^9.8.7",
    );
    expect(text(selection, "test/setup.ts")).toContain(
      'Bun.env.DATABASE_URL = ":memory:";',
    );
    expect(
      compose(selection, { ...OPTIONS, env: true }).files.find(
        (file) => file.path === ".env",
      )?.content,
    ).toContain("\nDATABASE_URL=./data/app.sqlite\n");
  });

  it("installs each module after security and before the routes, in the table's order", () => {
    const app = text(
      resolveSelection({ modules: ["sql", "cache", "jobs"] }),
      "src/app.ts",
    );
    const at = (line: string) => app.indexOf(line);
    expect(at("await installAppSecurity(app);")).toBeLessThan(
      at("await installJobs(app);"),
    );
    expect(at("await installJobs(app);")).toBeLessThan(
      at("await installCache(app);"),
    );
    expect(at("await installCache(app);")).toBeLessThan(
      at("await installDatabase(app);"),
    );
    expect(at("await installDatabase(app);")).toBeLessThan(at("app.get("));
  });

  it("each module has a section of its own in .env.example, after the app's, in the table's order", () => {
    const example = text(
      resolveSelection({ modules: ["sql", "jobs"] }),
      ".env.example",
    );
    expect(example.indexOf("1. App")).toBeLessThan(example.indexOf("2. Jobs"));
    expect(example.indexOf("2. Jobs")).toBeLessThan(
      example.indexOf("3. Database"),
    );
  });

  it("negative control: an app without a module has none of its files", () => {
    expect(added()).toEqual([]);
    expect(text(resolveSelection({}), "src/app.ts")).not.toContain(
      "installJobs",
    );
  });
});

describe("the marked places", () => {
  const snippets = {
    imports: ["import a;"],
    install: ["one();", "two();"],
    env: [],
    open: [],
    "auth-options": [],
    "test-imports": [],
    "test-env": [],
  };

  it("are replaced by their snippets at their indent, or removed when there are none", () => {
    expect(
      fillMarkedPlaces(
        "top\n// bunnery:imports\nfn {\n  // bunnery:install\n  // bunnery:env\n}\n",
        snippets,
        "x.ts",
      ),
    ).toBe("top\nimport a;\nfn {\n  one();\n  two();\n}\n");
  });

  it("negative control: a place no installer knows fails, naming the file", () => {
    expect(() =>
      fillMarkedPlaces("// bunnery:routes\n", snippets, "src/x.ts"),
    ).toThrow('src/x.ts: unknown marked place "routes"');
  });

  it("negative control: a template that names an unknown token fails", () => {
    const templates = join(scratch, "templates");
    for (const dir of ["shared", "base-common", "core/security"]) {
      Bun.spawnSync(["mkdir", "-p", join(templates, dir)]);
    }
    writeFileSync(join(templates, "shared", "README.md"), "# {{nope}}\n");
    expect(() =>
      compose(resolveSelection({}), { ...OPTIONS, templates }),
    ).toThrow("README.md: unknown token {{nope}}");
  });
});
