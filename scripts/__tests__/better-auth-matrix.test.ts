import type { ConsumerResult, Manifest } from "../nest-matrix";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import {
  authConsumers,
  baseDir,
  CHECKS,
  checkPlans,
  consumerAuthVersions,
  consumerWorkDir,
  findAuthManifests,
  formatSummary,
  hasAuthDependency,
  hasGenClient,
  hasUiGenClient,
  isAuthPackage,
  judgeConsumer,
  main,
  matrixDir,
  NEST_TESTS,
  UI_TESTS,
  nestAuthTests,
  parseArgs,
  pinConsumerCheck,
  REPO_ROOT,
  restorePeers,
  rewriteManifest,
  rsyncCommand,
} from "../better-auth-matrix";

const scratch = mkdtempSync(join(tmpdir(), "better-auth-matrix-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Writes `files` (relative path → content) under a new directory in the scratch. */
function tree(name: string, files: Record<string, string>): string {
  const root = join(scratch, name);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

/** Runs `main`, capturing what it prints. */
function capture(argv: string[]): { code: number; out: string } {
  const lines: string[] = [];
  const log = console.log;
  const error = console.error;
  console.log = (...a: unknown[]) => lines.push(a.join(" "));
  console.error = (...a: unknown[]) => lines.push(a.join(" "));
  try {
    return { code: main(argv), out: lines.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

describe("parseArgs", () => {
  it("takes exact versions, a prerelease included, after --prepare and --run", () => {
    const parsed = parseArgs([
      "--prepare",
      "1.7.0",
      "1.8.0-beta.12",
      "--run=1.7.0",
      "--only",
      "suite,consumer",
    ]);
    expect(parsed).toEqual({
      ok: true,
      args: {
        prepare: ["1.7.0", "1.8.0-beta.12"],
        run: ["1.7.0"],
        dryRun: false,
        list: false,
        fresh: false,
        only: ["suite", "consumer"],
        help: false,
      },
    });
  });

  it("refuses a range, a tag, a stray version, an unknown check and an empty command line", () => {
    for (const argv of [
      ["--prepare", "^1.7.0"],
      ["--prepare", "latest"],
      ["--run", "beta"],
      ["1.7.0"],
      ["--only", "suite,examples", "--run", "1.7.0"],
      ["--bogus"],
      ["--prepare"],
      [],
    ]) {
      expect(parseArgs(argv).ok).toBe(false);
    }
    expect(parseArgs(["--list"]).ok).toBe(true);
    expect(parseArgs(["--help"]).ok).toBe(true);
  });

  it("main exits 2 on bad usage and on a dot base, before touching anything", () => {
    expect(capture(["--prepare", "latest"]).code).toBe(2);
    const dot = capture([
      "--dir",
      join(scratch, ".hidden"),
      "--prepare",
      "1.7.0",
    ]);
    expect(dot.code).toBe(2);
    expect(dot.out).toContain(".hidden");
  });
});

describe("the copy's path", () => {
  it("defaults to a _scratch folder beside the checkout, and --dir beats BETTER_AUTH_MATRIX_DIR", () => {
    expect(baseDir(undefined, {}, "/work/bunnery")).toBe(
      "/work/_scratch/bunnery/better-auth-matrix",
    );
    expect(
      baseDir(undefined, { BETTER_AUTH_MATRIX_DIR: "/m" }, "/work/bunnery"),
    ).toBe("/m");
    expect(
      baseDir("/d", { BETTER_AUTH_MATRIX_DIR: "/m" }, "/work/bunnery"),
    ).toBe("/d");
  });

  it("names a copy by its version, a prerelease's dots included, and refuses a dot segment", () => {
    expect(matrixDir("/m", "1.8.0-beta.12")).toBe("/m/1.8.0-beta.12");
    expect(() => matrixDir("/m/.cache", "1.7.0")).toThrow("dot segment");
    expect(() => matrixDir("/m", "latest")).toThrow("exact version");
  });

  it("puts consumer-check's work beside the copy, and leaves the marker and logs out of the copy", () => {
    expect(consumerWorkDir("/m/1.7.0")).toBe("/m/cc-1.7.0");
    const cmd = rsyncCommand("/src", "/m/1.7.0");
    for (const flag of [
      "--exclude=node_modules",
      "--exclude=.git",
      "--exclude=dts",
      "--exclude=dist",
      "--exclude=/better-auth-matrix.json",
      "--exclude=/matrix-logs",
      "--delete",
    ])
      expect(cmd).toContain(flag);
    expect(cmd.slice(-2)).toEqual(["/src/", "/m/1.7.0/"]);
  });
});

describe("rewriteManifest", () => {
  const manifest: Manifest = {
    name: "@bunnery/auth",
    dependencies: { "@bunnery/common": "workspace:^" },
    peerDependencies: {
      "better-auth": ">=1.7.0 <2",
      "@better-auth/core": ">=1.7.0 <2",
      "@bunnery/sql": "workspace:^",
    },
    devDependencies: {
      "better-auth": "1.7.27",
      "@better-auth/core": "1.7.27",
      "@better-auth/test-utils": "1.7.27",
      typescript: "catalog:",
    },
  };

  it("pins better-auth and every @better-auth/* exactly, and leaves the rest alone", () => {
    const { manifest: out, changes } = rewriteManifest(manifest, "1.7.0");
    expect(out.devDependencies).toEqual({
      "better-auth": "1.7.0",
      "@better-auth/core": "1.7.0",
      "@better-auth/test-utils": "1.7.0",
      typescript: "catalog:",
    });
    expect(out.dependencies).toEqual(manifest.dependencies);
    expect(out.peerDependencies).toEqual(manifest.peerDependencies);
    expect(changes).toEqual([
      "devDependencies better-auth: 1.7.27 -> 1.7.0",
      "devDependencies @better-auth/core: 1.7.27 -> 1.7.0",
      "devDependencies @better-auth/test-utils: 1.7.27 -> 1.7.0",
    ]);
    // Pure: the input is untouched.
    expect(manifest.devDependencies?.["better-auth"]).toBe("1.7.27");
  });

  it("widens the peers for a prerelease's install, and restorePeers puts the published ranges back", () => {
    const { manifest: out, changes } = rewriteManifest(
      manifest,
      "1.8.0-beta.12",
    );
    expect(Bun.semver.satisfies("1.8.0-beta.12", ">=1.7.0 <2")).toBe(false);
    for (const name of ["better-auth", "@better-auth/core"]) {
      const range = out.peerDependencies![name];
      expect(Bun.semver.satisfies("1.8.0-beta.12", range)).toBe(true);
      expect(range.startsWith(">=1.7.0 <2 || ")).toBe(true);
    }
    expect(out.peerDependencies!["@bunnery/sql"]).toBe("workspace:^");
    expect(
      changes.filter((c) => c.startsWith("peerDependencies")),
    ).toHaveLength(2);

    const published = restorePeers(out, manifest);
    expect(published.peerDependencies).toEqual(manifest.peerDependencies);
    expect(published.devDependencies?.["better-auth"]).toBe("1.8.0-beta.12");
    // Negative control: without the restore, the copy's packaging test would read a widened range.
    expect(out.peerDependencies).not.toEqual(manifest.peerDependencies);
    expect(
      restorePeers({ name: "x", peerDependencies: { a: "1" } }, { name: "x" }),
    ).toEqual({ name: "x" });
  });

  it("pins a workspace catalog's better-auth entries", () => {
    const { manifest: out } = rewriteManifest(
      {
        workspaces: {
          packages: ["packages/*"],
          catalog: { "better-auth": "1.7.27", typescript: "6.0.3" },
          catalogs: { auth: { "@better-auth/core": "1.7.27" } },
        },
      },
      "1.7.0",
    );
    expect(out.workspaces).toEqual({
      packages: ["packages/*"],
      catalog: { "better-auth": "1.7.0", typescript: "6.0.3" },
      catalogs: { auth: { "@better-auth/core": "1.7.0" } },
    });
  });

  it("knows better-auth's packages, and nothing that merely sounds like one", () => {
    expect(isAuthPackage("better-auth")).toBe(true);
    expect(isAuthPackage("@better-auth/passkey")).toBe(true);
    expect(isAuthPackage("better-auth-ui")).toBe(false);
    expect(isAuthPackage("@bunnery/auth")).toBe(false);
    expect(
      hasAuthDependency({ peerDependencies: { "better-auth": "*" } }),
    ).toBe(true);
    expect(hasAuthDependency({ dependencies: { "better-auth-ui": "1" } })).toBe(
      false,
    );
  });
});

describe("the manifests and the consumer", () => {
  const root = tree("repo", {
    "package.json": JSON.stringify({
      name: "root",
      workspaces: ["packages/*"],
    }),
    "packages/auth/package.json": JSON.stringify({
      name: "@bunnery/auth",
      devDependencies: { "better-auth": "1.7.27" },
      scripts: { "gen:client": "bun-client generate" },
    }),
    "packages/nest/package.json": JSON.stringify({
      name: "@bunnery/nest",
      peerDependencies: { "@bunnery/auth": "workspace:^" },
    }),
    "packages/auth/node_modules/x/package.json": JSON.stringify({
      dependencies: { "better-auth": "1" },
    }),
    ".hidden/package.json": JSON.stringify({
      dependencies: { "better-auth": "1" },
    }),
    "docs/plans/x/package.json": JSON.stringify({
      dependencies: { "better-auth": "1" },
    }),
  });

  it("finds the manifests that name better-auth, skipping node_modules, dot directories and docs/", () => {
    expect(findAuthManifests(root)).toEqual([
      join("packages", "auth", "package.json"),
    ]);
    expect(authConsumers(root)).toEqual([join("packages", "auth")]);
  });

  it("sees bun-auth's gen:client (PR-A7) only where the base has it", () => {
    expect(hasGenClient(root)).toBe(true);
    const without = tree("no-gen", {
      "packages/auth/package.json": JSON.stringify({ scripts: {} }),
    });
    expect(hasGenClient(without)).toBe(false);
  });

  it("sees bun-ui's gen:client:auth only where the base has it", () => {
    const withUi = tree("ui-gen", {
      "packages/ui/package.json": JSON.stringify({
        scripts: { "gen:client:auth": "bun-client generate" },
      }),
    });
    expect(hasUiGenClient(withUi)).toBe(true);
    // Negative controls: gen:client alone, and no @bunnery/ui at all.
    const allMaps = tree("ui-gen-all", {
      "packages/ui/package.json": JSON.stringify({
        scripts: { "gen:client": "bun-client generate" },
      }),
    });
    expect(hasUiGenClient(allMaps)).toBe(false);
    expect(hasUiGenClient(root)).toBe(false);
  });

  it("the repository's bun-ui has gen:client:auth, and gen:client runs it", () => {
    expect(hasUiGenClient(REPO_ROOT)).toBe(true);
    const scripts = (
      JSON.parse(
        readFileSync(join(REPO_ROOT, "packages/ui/package.json"), "utf8"),
      ) as { scripts: Record<string, string> }
    ).scripts;
    expect(scripts["gen:client"]).toContain("bun run gen:client:auth");
    expect(scripts["gen:client:auth"]).toContain("app/auth/api/routes.gen.ts");
  });

  it("pins the consumer-check consumer's better-auth packages to the column", () => {
    const pinned = pinConsumerCheck(
      {
        consumerLib: ["DOM"],
        consumerDependencies: [
          "better-auth@1.7.27",
          "@better-auth/core@1.7.27",
          "zod@4.1.0",
        ],
      },
      "1.7.0",
    );
    expect(pinned).toEqual({
      consumerLib: ["DOM"],
      consumerDependencies: [
        "zod@4.1.0",
        "better-auth@1.7.0",
        "@better-auth/core@1.7.0",
      ],
    });
    // A consumer that listed none still gets better-auth, at the column.
    expect(pinConsumerCheck({}, "1.7.0").consumerDependencies).toEqual([
      "better-auth@1.7.0",
    ]);
  });

  it("pins the repository's own bun-auth consumer-check.json the same way", () => {
    const config = JSON.parse(
      readFileSync(
        join(REPO_ROOT, "packages/auth/consumer-check.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const deps = pinConsumerCheck(config, "1.7.0")
      .consumerDependencies as string[];
    const auth = deps.filter((d) => d.includes("better-auth"));
    expect(auth.length).toBeGreaterThan(0);
    for (const d of auth) expect(d.endsWith("@1.7.0")).toBe(true);
  });
});

describe("the checks", () => {
  it("runs bun-auth's suite, its checker, bun-nest's and bun-ui's ./auth tests and consumer-check, in order", () => {
    const dir = tree("copy-nest", {
      [`${NEST_TESTS}/auth.nest.test.ts`]:
        'import { makeAuth } from "./authFixtures";',
      [`${NEST_TESTS}/authGateway.nest.test.ts`]:
        'import type { AuthSession } from "@bunnery/auth";',
      [`${UI_TESTS}/server/authUi.test.ts`]: "",
    });
    const plans = checkPlans(dir, CHECKS, "bun");
    expect(plans.map((p) => [p.name, p.cwd, p.cmd.join(" ")])).toEqual([
      ["suite", "packages/auth", "bun run test"],
      ["check", "packages/auth", "bun --check"],
      [
        "nest",
        "packages/nest",
        "bun test --check ./__tests__/auth.nest.test.ts ./__tests__/authGateway.nest.test.ts",
      ],
      ["ui", "packages/ui", "bun test --check --parallel ./__tests__/auth"],
      [
        "consumer",
        ".",
        `bun scripts/consumer-check.ts packages/auth --work ${consumerWorkDir(dir)} --save ${join(dir, "matrix-logs", "consumer-check.json")}`,
      ],
    ]);
    expect(plans.filter((p) => p.checkerEnv).map((p) => p.name)).toEqual([
      "check",
    ]);
    expect(plans.every((p) => p.skip === undefined)).toBe(true);
  });

  it("skips bun-nest's ./auth tests visibly on a base without them", () => {
    const dir = tree("copy-plain", { "x.txt": "" });
    const nest = checkPlans(dir, ["nest"], "bun")[0];
    expect(nest.cmd).toEqual([]);
    expect(nest.skip).toContain(NEST_TESTS);
  });

  it("skips bun-ui's ./auth tests visibly on a base without the sign-in pages", () => {
    const dir = tree("copy-no-ui", { "x.txt": "" });
    const ui = checkPlans(dir, ["ui"], "bun")[0];
    expect(ui.cmd).toEqual([]);
    expect(ui.skip).toContain(UI_TESTS);
  });

  it("picks bun-nest's tests by what they import, not by name or by a comment", () => {
    const dir = tree("copy-pick", {
      [`${NEST_TESTS}/auth.nest.test.ts`]:
        'import { x } from "./authFixtures";',
      [`${NEST_TESTS}/plugins.test.ts`]:
        'import { admin } from "better-auth/plugins";',
      [`${NEST_TESTS}/core.test.ts`]:
        'import type { X } from "@better-auth/core/context";',
      [`${NEST_TESTS}/sub/deep.test.ts`]:
        'import { mountAuth } from "@bunnery/auth/serve";',
      // Negative controls: a comment, a lookalike package, a non-test file.
      [`${NEST_TESTS}/webRequest.nest.test.ts`]:
        '// hands better-auth\'s handler the request\nimport { x } from "./helpers";',
      [`${NEST_TESTS}/lookalike.test.ts`]:
        'import { x } from "better-auth-ui";',
      [`${NEST_TESTS}/authFixtures.ts`]:
        'import { betterAuth } from "better-auth";',
    });
    expect(nestAuthTests(dir)).toEqual([
      "./__tests__/auth.nest.test.ts",
      "./__tests__/core.test.ts",
      "./__tests__/plugins.test.ts",
      "./__tests__/sub/deep.test.ts",
    ]);
  });

  it("filters by --only", () => {
    expect(
      checkPlans(scratch, ["consumer", "suite"]).map((p) => p.name),
    ).toEqual(["suite", "consumer"]);
  });
});

describe("judging consumer-check", () => {
  const result: ConsumerResult = {
    typescript: "6.0.3",
    cells: [
      { key: "@bunnery/auth bundler/slc", status: "OK" },
      { key: "@bunnery/auth node16/strict", status: "OK" },
    ],
    runtime: { "@bunnery/auth": "ok" },
    leaks: [],
  };

  it("passes a green run whose consumers installed the column's better-auth", () => {
    const v = judgeConsumer(0, "", result, ["1.7.0", "1.7.0"], "1.7.0");
    expect(v.ok).toBe(true);
    expect(v.detail).toContain("2/2 cells OK");
    expect(v.detail).toContain("better-auth 1.7.0");
  });

  it("negative controls: the lock's better-auth in a consumer, none at all, a red cell, no result", () => {
    expect(judgeConsumer(0, "", result, ["1.7.27"], "1.7.0").problems).toEqual([
      "a consumer installed better-auth 1.7.27, not 1.7.0",
    ]);
    expect(judgeConsumer(0, "", result, [], "1.7.0").ok).toBe(false);
    const red = {
      ...result,
      cells: [{ key: "k", status: "PROBE-ERRORS(1)" }],
    };
    expect(judgeConsumer(1, "x", red, ["1.7.0"], "1.7.0").ok).toBe(false);
    expect(judgeConsumer(1, "boom", null, [], "1.7.0").detail).toContain(
      "no result saved",
    );
  });

  it("reads the better-auth each consumer installed", () => {
    const work = tree("cc", {
      "consumer/node_modules/better-auth/package.json": JSON.stringify({
        version: "1.7.0",
      }),
      "consumer-peers-bunnery_sql/node_modules/better-auth/package.json":
        JSON.stringify({ version: "1.7.0" }),
      "other/node_modules/better-auth/package.json": JSON.stringify({
        version: "9.9.9",
      }),
    });
    expect(consumerAuthVersions(work)).toEqual(["1.7.0", "1.7.0"]);
    expect(consumerAuthVersions(join(scratch, "absent"))).toEqual([]);
  });
});

describe("output", () => {
  it("summarises per version and exits 1 on any failure, and on nothing", () => {
    const summary = formatSummary([
      {
        version: "1.7.0",
        label: "bun-auth suite",
        ok: true,
        detail: "",
        problems: [],
      },
      {
        version: "1.7.0",
        label: "consumer-check bun-auth",
        ok: false,
        detail: "",
        problems: [],
      },
    ]);
    expect(summary).toContain("better-auth-matrix summary");
    expect(summary).toContain(
      "1 of 2 checks passed; FAIL: consumer-check bun-auth",
    );
    expect(summary).toContain("-> exit 1");
  });

  it("dry-runs the repository's own plan without touching anything", () => {
    const base = join(scratch, "base");
    const { code, out } = capture([
      "--dir",
      base,
      "--dry-run",
      "--prepare",
      "1.7.0",
      "--run",
      "1.7.0",
    ]);
    expect(code).toBe(0);
    expect(out).toContain(
      "packages/auth/package.json: devDependencies better-auth: ",
    );
    expect(out).toContain("better-auth@1.7.0");
    expect(out).toContain("bun run test");
    expect(out).toContain("consumer-check.ts packages/auth");
    expect(() => readFileSync(join(base, "1.7.0", "package.json"))).toThrow();
  });
});
