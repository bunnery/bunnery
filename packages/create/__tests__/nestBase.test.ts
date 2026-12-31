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
import { z } from "zod";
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

/** What `run` throws, as an `Error` (a thrown value that is not one is wrapped), or `undefined`. */
function thrown<Result>(run: () => Result): Error | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
  return undefined;
}

const nest = resolveSelection({ base: "nest" });
const bare = resolveSelection({ base: "nest", without: ["security"] });

describe("the nest base", () => {
  it("has these files: one role per file, and no file of the common base's", () => {
    expect(paths(nest)).toEqual([
      ".env.example",
      ".gitattributes",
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
      z
        .object({ dependencies: z.record(z.string(), z.string()) })
        .parse(JSON.parse(text(selection, "package.json")));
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

describe("auth and encryption on the nest base", () => {
  const auth = resolveSelection({ base: "nest", modules: ["auth"] });
  const authTwin = resolveSelection({ modules: ["auth"] });
  const authBare = resolveSelection({
    base: "nest",
    modules: ["auth"],
    without: ["security"],
  });
  const encryption = resolveSelection({
    base: "nest",
    modules: ["encryption"],
  });
  const encryptionTwin = resolveSelection({ modules: ["encryption"] });

  /** The app's code (`src/`), joined. */
  const code = (selection: Selection) =>
    compose(selection, OPTIONS)
      .files.filter((file) => file.path.startsWith("src/"))
      .map((file) => file.content)
      .join("\n");

  it("adds Nest module folders, one role per file, and no common file", () => {
    const made = paths(auth).filter(
      (path) => !paths(nest).includes(path) && path.startsWith("src/"),
    );
    expect(made).toEqual([
      "src/auth/auth.controller.ts",
      "src/auth/auth.dto.ts",
      "src/auth/auth.interface.ts",
      "src/auth/auth.module.ts",
      "src/auth/auth.service.ts",
      "src/db/db.controller.ts",
      "src/db/db.dto.ts",
      "src/db/db.interface.ts",
      "src/db/db.module.ts",
      "src/db/db.service.ts",
      "src/passwords.ts",
      "src/security/security.service.ts",
    ]);
    expect(
      paths(encryption).filter(
        (path) => !paths(nest).includes(path) && path.startsWith("src/"),
      ),
    ).toEqual([
      "src/client/encrypted.ts",
      "src/encryption/encryption.controller.ts",
      "src/encryption/encryption.dto.ts",
      "src/encryption/encryption.module.ts",
    ]);
    for (const path of [...paths(auth), ...paths(encryption)]) {
      expect(path, path).not.toMatch(/^src\/(?:auth|encryption|security)\.ts$/);
    }
  });

  it("hashes passwords with the common app's src/passwords.ts, word for word", () => {
    expect(template("modules-nest/auth/src/passwords.ts")).toBe(
      template("modules/auth/src/passwords.ts"),
    );
    expect(text(auth, "src/passwords.ts")).toBe(
      text(authTwin, "src/passwords.ts"),
    );
  });

  it("negative control: a changed copy would not pass the comparison above", () => {
    const changed = template("modules-nest/auth/src/passwords.ts").replace(
      "timeCost: 1",
      "timeCost: 2",
    );
    expect(changed).not.toBe(template("modules/auth/src/passwords.ts"));
  });

  it("has the common app's settings and test setup, and the same packages", () => {
    for (const [one, twin] of [
      [auth, authTwin],
      [encryption, encryptionTwin],
    ] as const) {
      expect(text(one, ".env.example")).toBe(text(twin, ".env.example"));
      expect(text(one, "src/env.ts")).toBe(text(twin, "src/env.ts"));
      const nestDeps = compose(one, OPTIONS).manifest.dependencies;
      const commonDeps = compose(twin, OPTIONS).manifest.dependencies;
      for (const name of Object.keys(commonDeps))
        expect(nestDeps[name], name).toBe(commonDeps[name]);
    }
    const setup = text(auth, "test/setup.ts");
    expect(setup).toContain(
      'import { hashPasswordsForTests } from "../src/passwords";',
    );
    expect(setup).toContain("hashPasswordsForTests();");
  });

  it("refuses a request without a session as requireSession() does, set in one place", () => {
    const all = code(auth);
    expect(all.match(/refusals: "problem"/g)).toHaveLength(1);
    expect(text(auth, "src/auth/auth.module.ts")).toContain(
      'refusals: "problem"',
    );
  });

  it("limits better-auth's sign-ins with security, and keeps no login stub (negative control: without auth the stub stays)", () => {
    expect(paths(auth)).not.toContain("src/security/security.controller.ts");
    expect(text(auth, "src/security/security.module.ts")).toContain(
      'profile: "login"',
    );
    expect(text(auth, "src/auth/auth.service.ts")).toContain(
      "rateLimit: { enabled: false },",
    );
    expect(text(authBare, "src/auth/auth.service.ts")).not.toContain(
      "rateLimit",
    );
    expect(paths(authBare).some((path) => path.includes("security"))).toBe(
      false,
    );
    expect(paths(nest)).toContain("src/security/security.controller.ts");
  });

  it("imports AppAuthModule after the database, and AppEncryptionModule, in AppModule", () => {
    const appModule = text(auth, "src/app.module.ts");
    const order = [
      "AppSecurityModule,",
      "DatabaseModule,",
      "AppAuthModule,",
    ].map((line) => appModule.indexOf(line));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text(encryption, "src/app.module.ts")).toContain(
      "AppEncryptionModule,",
    );
  });

  it("names the Nest files in README and AGENTS.md (negative control: the common app names its own)", () => {
    for (const path of ["README.md", "AGENTS.md"]) {
      expect(text(auth, path), path).toContain("`src/auth/`");
      expect(text(auth, path), path).not.toContain("`src/auth.ts`");
      expect(text(authTwin, path), path).toContain("`src/auth.ts`");
      expect(text(encryption, path), path).toContain("`src/encryption/`");
      expect(text(encryptionTwin, path), path).toContain("`src/encryption.ts`");
    }
    expect(text(auth, "AGENTS.md")).toContain("@UseGuards(AuthGuard)");
    expect(text(encryption, "AGENTS.md")).toContain("@Encrypted()");
  });

  it("keeps the tests the common app runs, against createApp()", () => {
    for (const [one, path] of [
      [auth, "test/auth.test.ts"],
      [auth, "test/security.test.ts"],
      [encryption, "test/encryption.test.ts"],
    ] as const) {
      expect(text(one, path), path).not.toContain("closeApp");
      expect(text(one, path), path).not.toContain("setDefaultTimeout");
    }
    expect(text(auth, "test/security.test.ts")).not.toMatch(/\b30_000\b/);
  });
});

describe("the ui module on the nest base", () => {
  const ui = resolveSelection({ base: "nest", modules: ["jobs", "ui"] });
  const uiTwin = resolveSelection({ modules: ["jobs", "ui"] });
  const securityOnly = resolveSelection({ base: "nest", modules: ["ui"] });
  const jobsOnly = resolveSelection({
    base: "nest",
    modules: ["jobs", "ui"],
    without: ["security"],
  });
  const jobs = resolveSelection({ base: "nest", modules: ["jobs"] });

  it("brings auth, and is refused without security and jobs as on the common base", () => {
    expect(securityOnly.modules).toContain("auth");
    const nestError = thrown(() =>
      resolveSelection({
        base: "nest",
        modules: ["ui"],
        without: ["security"],
      }),
    );
    const commonError = thrown(() =>
      resolveSelection({ modules: ["ui"], without: ["security"] }),
    );
    expect(nestError).toBeInstanceOf(ScaffoldError);
    expect(nestError).toEqual(commonError);
  });

  it("adds src/admin/, a folder per console and src/documents.ts, one role per file, and no common file", () => {
    const auth = resolveSelection({
      base: "nest",
      modules: ["jobs", "auth"],
    });
    expect(
      paths(ui).filter(
        (path) => !paths(auth).includes(path) && path.startsWith("src/"),
      ),
    ).toEqual([
      "src/admin/admin.interface.ts",
      "src/admin/admin.module.ts",
      "src/admin/admin.service.ts",
      "src/documents.ts",
      "src/jobs-console/jobs-console.module.ts",
      "src/jobs-console/jobs-console.service.ts",
      "src/security-console/security-console.module.ts",
      "src/security-console/security-console.service.ts",
    ]);
    expect(paths(securityOnly)).not.toContain(
      "src/jobs-console/jobs-console.module.ts",
    );
    expect(paths(jobsOnly)).not.toContain(
      "src/security-console/security-console.module.ts",
    );
    for (const path of paths(ui))
      expect(path, path).not.toMatch(
        /^src\/(?:admin|securityConsole|jobsConsole)\.ts$/,
      );
  });

  it("imports AdminModule after auth, then each console's module, in AppModule", () => {
    const appModule = text(ui, "src/app.module.ts");
    const order = [
      "JobsModule,",
      "AppAuthModule,",
      "AdminModule.forRoot(ADMIN_PATHS.security),",
      "SecurityConsoleModule,",
      "JobsConsoleModule,",
    ].map((line) => appModule.indexOf(line));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text(jobsOnly, "src/app.module.ts")).toContain(
      "AdminModule.forRoot(ADMIN_PATHS.jobs),",
    );
  });

  it("publishes the jobs' events for the console: its jobs module differs from the plain one by those two lines alone", () => {
    const plain = text(jobs, "src/jobs/jobs.module.ts").split("\n");
    const withUi = text(ui, "src/jobs/jobs.module.ts").split("\n");
    const added = withUi.filter((line) => !plain.includes(line));
    expect(added).toEqual([
      "        // The jobs console shows the jobs' events live.",
      "        publishEvents: true,",
    ]);
    expect(plain.filter((line) => !withUi.includes(line))).toEqual([]);
    expect(withUi).toHaveLength(plain.length + 2);
    expect(text(jobs, "src/jobs/jobs.module.ts")).not.toContain(
      "publishEvents",
    );
  });

  it("serves the jobs API with @bunnery/nest's BunJobsApiModule, and puts the consoles on the router as the app starts", () => {
    const module = text(ui, "src/jobs-console/jobs-console.module.ts");
    expect(module).toContain("BunJobsApiModule.forRootAsync({");
    expect(text(ui, "src/jobs-console/jobs-console.service.ts")).toContain(
      "@InjectJobsApi()",
    );
    expect(text(ui, "src/admin/admin.module.ts")).toContain("global: true");
    for (const path of [
      "src/admin/admin.service.ts",
      "src/security-console/security-console.service.ts",
      "src/jobs-console/jobs-console.service.ts",
    ])
      expect(text(ui, path), path).toContain("onModuleInit(): void {");
  });

  it("has the common app's settings, scripts, dependencies and typed-client source", () => {
    for (const [one, twin] of [
      [ui, uiTwin],
      [securityOnly, resolveSelection({ modules: ["ui"] })],
      [
        jobsOnly,
        resolveSelection({ modules: ["jobs", "ui"], without: ["security"] }),
      ],
    ] as const) {
      expect(text(one, ".env.example")).toBe(text(twin, ".env.example"));
      expect(text(one, "src/env.ts")).toBe(text(twin, "src/env.ts"));
      const made = compose(one, OPTIONS).manifest;
      const common = compose(twin, OPTIONS).manifest;
      for (const name of Object.keys(common.dependencies))
        expect(made.dependencies[name], name).toBe(common.dependencies[name]);
      expect(made.scripts["gen:client"]).toBe(common.scripts["gen:client"]);
    }
  });

  it("keeps the tests the common app runs, against createApp()", () => {
    for (const path of [
      "test/signIn.test.ts",
      "test/securityConsole.test.ts",
      "test/jobsConsole.test.ts",
      "test/operators.ts",
    ]) {
      expect(paths(ui), path).toContain(path);
      expect(text(ui, path), path).not.toContain("closeApp");
    }
  });

  it("names the Nest files in README and AGENTS.md (negative control: the common app names its own)", () => {
    for (const path of ["README.md", "AGENTS.md"]) {
      expect(text(ui, path), path).toContain("`src/admin/`");
      expect(text(ui, path), path).toContain("`src/security-console/`");
      expect(text(ui, path), path).toContain("`src/jobs-console/`");
      expect(text(ui, path), path).not.toContain("`src/admin.ts`");
      expect(text(uiTwin, path), path).toContain("`src/admin.ts`");
    }
  });

  it("is made by the command (exit 0), as any other set", async () => {
    const dir = mkdtempSync(join(tmpdir(), "create-nest-ui-"));
    try {
      const run = Bun.spawnSync(
        [
          process.execPath,
          join(import.meta.dir, "../lib/cli.ts"),
          join(dir, "app"),
          "--base",
          "nest",
          "--with",
          "ui",
          "--yes",
          "--no-git",
          "--no-install",
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(run.exitCode, run.stderr.toString()).toBe(0);
      expect(existsSync(join(dir, "app/src/admin/admin.module.ts"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
