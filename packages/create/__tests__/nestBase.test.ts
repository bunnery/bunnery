/**
 * The `nest` base: a NestJS app on @bunnery/nest with the same routes,
 * settings and typed client as the `common` base, one role per file, and
 * each part of the core and each module as a Nest module.
 */
import type { Selection } from "../lib/selection";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { describe, expect, it } from "bun:test";
import { compose, TEMPLATES } from "../lib/compose";
import { ScaffoldError } from "../lib/errors";
import { resolveSelection } from "../lib/selection";
import { mapFile } from "../scripts/client-maps";
import { OPTION_SETS, SHIPPED_MAPS } from "../scripts/sets";

const OPTIONS = {
  name: "my-app",
  version: "9.8.7",
  agentRules: true,
  env: false,
};

/** The paths `selection` makes. */
const paths = (selection: Selection) =>
  compose(selection, OPTIONS).files.map((file) => file.path);

/** The text of `path` in `selection`'s app. */
const text = (selection: Selection, path: string) =>
  compose(selection, OPTIONS).files.find((file) => file.path === path)
    ?.content ?? "";

/** The template file at `path`. */
const template = (path: string) => readFileSync(join(TEMPLATES, path), "utf8");

/** What `run` throws, or `undefined`. */
function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

const nest = resolveSelection({ base: "nest" });
const bare = resolveSelection({ base: "nest", without: ["security"] });

describe("the nest base", () => {
  it("has these files: one role per file, and no file of the common base's", () => {
    expect(paths(nest)).toEqual([
      ".env.example",
      ".gitignore",
      "AGENTS.md",
      "README.md",
      "bunfig.toml",
      "package.json",
      "src/app.controller.ts",
      "src/app.dto.ts",
      "src/app.interface.ts",
      "src/app.module.ts",
      "src/app.ts",
      "src/client/api.gen.ts",
      "src/client/index.ts",
      "src/env.ts",
      "src/hello/hello.controller.ts",
      "src/hello/hello.dto.ts",
      "src/hello/hello.service.ts",
      "src/main.ts",
      "src/security/security.controller.ts",
      "src/security/security.dto.ts",
      "src/security/security.module.ts",
      "test/app.test.ts",
      "test/client.test.ts",
      "test/security.test.ts",
      "test/setup.ts",
      "tsconfig.json",
    ]);
  });

  it("starts from src/main.ts, and depends on @bunnery/nest and NestJS", () => {
    const { manifest } = compose(nest, OPTIONS);
    expect(manifest.scripts).toMatchObject({
      dev: "bun --hot src/main.ts",
      start: "bun src/main.ts",
      "gen:client":
        "BUN_OPTIONS=--preload=./test/setup.ts bun-client generate --module src/app.ts --export createApp --out src/client/api.gen.ts",
    });
    expect(Object.keys(manifest.dependencies)).toEqual([
      "@bunnery/client",
      "@bunnery/common",
      "@bunnery/contract",
      "@bunnery/nest",
      "@bunnery/security",
      "@nestjs/common",
      "@nestjs/core",
      "reflect-metadata",
      "rxjs",
      "zod",
    ]);
  });

  it("puts security in AppModule's imports, and leaves no marked place", () => {
    const module = text(nest, "src/app.module.ts");
    expect(module).toContain(
      'import { AppSecurityModule } from "./security/security.module";',
    );
    expect(module).toMatch(
      /StandardValidationModule,\n\s+AppSecurityModule,\n/,
    );
    for (const file of compose(nest, OPTIONS).files)
      expect({
        path: file.path,
        marked: file.content.includes("// bunnery:"),
      }).toEqual({ path: file.path, marked: false });
  });

  it("has the decorator settings NestJS needs", () => {
    expect(
      JSON.parse(text(nest, "tsconfig.json").replaceAll(/^\s*\/\/.*$/gm, "")),
    ).toMatchObject({
      compilerOptions: {
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
      },
    });
  });

  it("says how to make another app on the same base, and follows Nest's rules", () => {
    expect(text(nest, "README.md")).toContain(
      "`bun create bunnery --base nest scratch-app --with jobs`",
    );
    const agents = text(nest, "AGENTS.md");
    expect(agents).toContain("`@Validate({ params, query, body, responses })`");
    expect(agents).toContain("**One role per file**");
    expect(agents).not.toContain("validate(schemas, { responses })");
    // The negative control: the common base keeps its own.
    expect(text(resolveSelection({}), "AGENTS.md")).toContain(
      "validate(schemas, { responses })",
    );
    expect(text(resolveSelection({}), "README.md")).toContain(
      "`bun create bunnery scratch-app --with jobs`",
    );
  });

  it("without security has no security folder, test or dependency", () => {
    const made = paths(bare);
    expect(made.filter((path) => path.includes("security"))).toEqual([]);
    expect(text(bare, "src/app.module.ts")).not.toContain("AppSecurityModule");
    expect(compose(bare, OPTIONS).manifest.dependencies).not.toHaveProperty(
      "@bunnery/security",
    );
  });
});

describe("what the two bases share", () => {
  it("the settings and the typed client's factory are the common base's, word for word", () => {
    for (const path of ["src/env.ts", "src/client/index.ts"])
      expect({
        path,
        same: template(`base-nest/${path}`) === template(`base-common/${path}`),
      }).toEqual({ path, same: true });
  });

  it("each nest set's typed client is its common twin's, route for route", () => {
    const nestSets = SHIPPED_MAPS.filter((key) => key.startsWith("nest"));
    expect(nestSets.length).toBeGreaterThan(0);
    for (const key of nestSets) {
      const twin = key.replace(/^nest/, "common");
      expect(SHIPPED_MAPS).toContain(twin);
      expect({
        key,
        same:
          readFileSync(mapFile(key), "utf8") ===
          readFileSync(mapFile(twin), "utf8"),
      }).toEqual({ key, same: true });
    }
  });

  it("negative control: two sets with different routes have different maps", () => {
    expect(readFileSync(mapFile("nest"), "utf8")).not.toBe(
      readFileSync(mapFile("nest-without-security"), "utf8"),
    );
  });

  it("every nest set has a common twin among the option sets", () => {
    for (const set of OPTION_SETS.filter((one) => one.base === "nest")) {
      const twin = OPTION_SETS.find(
        (one) => one.key === set.key.replace(/^nest/, "common"),
      );
      expect({ key: set.key, twin: twin?.modules }).toEqual({
        key: set.key,
        twin: set.modules,
      });
    }
  });
});

describe("stopping", () => {
  it("says a nest app ends with status 143 after a SIGTERM (negative control: the common app says 0)", () => {
    const common = resolveSelection({});
    expect(text(nest, "README.md")).toContain("## Stopping");
    expect(text(nest, "README.md")).toContain("the exit status is 143");
    expect(text(nest, "README.md")).not.toContain("src/lifecycle.ts");
    expect(text(common, "README.md")).toContain("exits with status 0");
    expect(text(common, "README.md")).not.toContain("143");
  });
});

describe("the packages on the nest base", () => {
  const all = resolveSelection({
    base: "nest",
    modules: ["jobs", "cache", "sql"],
  });
  const twin = resolveSelection({ modules: ["jobs", "cache", "sql"] });

  it("adds a module folder per package, one role per file, and none of the common base's files", () => {
    const made = paths(all).filter(
      (path) => !paths(nest).includes(path) && path.startsWith("src/"),
    );
    expect(made).toEqual([
      "src/cache/cache.controller.ts",
      "src/cache/cache.dto.ts",
      "src/cache/cache.module.ts",
      "src/cache/cache.service.ts",
      "src/db/db.controller.ts",
      "src/db/db.dto.ts",
      "src/db/db.interface.ts",
      "src/db/db.module.ts",
      "src/db/db.service.ts",
      "src/jobs/jobs.controller.ts",
      "src/jobs/jobs.dto.ts",
      "src/jobs/jobs.interface.ts",
      "src/jobs/jobs.module.ts",
      "src/jobs/jobs.service.ts",
    ]);
    for (const path of made) {
      expect(path, path).toMatch(
        /\/[a-z]+\.(?:module|controller|service|dto|interface)\.ts$/,
      );
    }
  });

  it("imports each package's module in AppModule, after security", () => {
    const appModule = text(all, "src/app.module.ts");
    const order = [
      "AppSecurityModule,",
      "JobsModule,",
      "AppCacheModule,",
      "DatabaseModule,",
    ].map((line) => appModule.indexOf(line));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(appModule).not.toContain("bunnery:");
    expect(appModule).not.toContain("installJobs");
  });

  it("has the common app's settings, scripts and dependencies on the packages", () => {
    expect(text(all, ".env.example")).toBe(text(twin, ".env.example"));
    const manifest = (selection: Selection) =>
      JSON.parse(text(selection, "package.json")) as {
        dependencies: Record<string, string>;
      };
    for (const name of ["@bunnery/jobs", "@bunnery/cache", "@bunnery/sql"]) {
      expect(manifest(all).dependencies[name], name).toBe(
        manifest(twin).dependencies[name],
      );
    }
    expect(text(all, "src/env.ts")).toBe(text(twin, "src/env.ts"));
  });

  it("names the Nest files in README and AGENTS.md, not the common ones (negative control: the common app names its own)", () => {
    for (const path of ["README.md", "AGENTS.md"]) {
      const nestText = text(all, path);
      expect(nestText, path).toContain("`src/jobs/`");
      expect(nestText, path).not.toContain("`src/jobs.ts`");
      expect(text(twin, path), path).toContain("`src/jobs.ts`");
    }
    expect(text(all, "AGENTS.md")).toContain("src/db/db.service.ts");
  });

  it("keeps the tests the common app runs, against createApp()", () => {
    for (const path of [
      "test/jobs.test.ts",
      "test/cache.test.ts",
      "test/db.test.ts",
    ]) {
      expect(text(all, path), path).toContain("await app.close();");
      expect(text(all, path), path).not.toContain("closeApp");
    }
  });
});

describe("a module not yet written for the nest base", () => {
  it("is refused as a set (exit 2), naming each, never made from the common files", () => {
    for (const name of ["auth", "encryption", "ui"]) {
      const error = thrown(() =>
        resolveSelection({ base: "nest", modules: [name] }),
      );
      expect(error, name).toBeInstanceOf(ScaffoldError);
      expect((error as ScaffoldError).code, name).toBe("refused-set");
      expect((error as ScaffoldError).message, name).toContain(
        "not available on the nest base yet",
      );
    }
    const both = thrown(() =>
      resolveSelection({ base: "nest", modules: ["auth", "encryption"] }),
    ) as ScaffoldError;
    expect(both.message).toStartWith(
      "auth and encryption are not available on the nest base yet.",
    );
  });

  it("negative control: on the common base, and for jobs, cache and sql on nest, nothing is refused here", () => {
    expect(() => resolveSelection({ modules: ["auth"] })).not.toThrow();
    expect(() =>
      resolveSelection({ base: "nest", modules: ["jobs", "cache", "sql"] }),
    ).not.toThrow();
  });

  it("exits 2 from the command, writing nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "create-nest-refusal-"));
    try {
      const run = Bun.spawnSync(
        [
          process.execPath,
          join(import.meta.dir, "../lib/cli.ts"),
          join(dir, "app"),
          "--base",
          "nest",
          "--with",
          "auth",
          "--yes",
          "--no-git",
          "--no-install",
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(run.exitCode).toBe(2);
      expect(run.stderr.toString()).toContain(
        "not available on the nest base yet",
      );
      expect(existsSync(join(dir, "app"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
