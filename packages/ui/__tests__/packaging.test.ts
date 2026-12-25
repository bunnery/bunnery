/**
 * The published shape: `exports` and the declaration build.
 *
 * The end-to-end proof is the consumer check against a packed tarball
 * (`bun scripts/consumer-check.ts packages/ui` from the repo root),
 * which is too slow for `bun test`. These are the invariants that check
 * depends on, cheap enough to hold on every run.
 */

import type { CheckConfig, Manifest } from "../scripts/build-declarations";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import process from "node:process";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  checkPeerScopes,
  emitter,
  rewrite,
  typesTarget,
} from "../scripts/build-declarations";
import {
  declarationOf,
  embedEntries,
  emitEmbedDeclarations,
  verifyEmbed,
} from "../scripts/build-declarations-embed";

const ROOT = resolve(import.meta.dir, "..");

/** One conditional `exports` entry. */
interface Conditions {
  /** In-repo source, selected by the repo's `customConditions`. */
  "@bunnery/source": string;
  /** The built declaration. */
  types: string;
  /** What Bun runs. */
  default: string;
}

const manifest = (await Bun.file(join(ROOT, "package.json")).json()) as {
  exports: Record<string, string | Conditions>;
  files: string[];
  main: string;
  types: string;
  scripts: Record<string, string>;
  peerDependencies: Record<string, string>;
  peerDependenciesMeta: Record<string, { optional?: boolean }>;
};

const checkConfig = (await Bun.file(
  join(ROOT, "consumer-check.json"),
).json()) as CheckConfig;

/** Directories under `lib/` that have an `index.ts`, as `./lib/...` subpaths. */
function directoryEntries(dir = join(ROOT, "lib")): string[] {
  const found: string[] = [];
  if (existsSync(join(dir, "index.ts"))) {
    found.push(`./${relative(ROOT, dir)}`);
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory())
      found.push(...directoryEntries(join(dir, entry.name)));
  }
  return found;
}

/**
 * The mount entries (embedding.md §3): Bun and a host's bundler load the
 * prebuilt module in `dist/`, built on `prepack` (and by `build:types`);
 * the types, and the repository's source condition, are the typed facade
 * in `lib/<ui>/mount.ts`.
 */
const MOUNT_KEYS = [
  "./jobs/mount",
  "./security/mount",
  "./docs/mount",
  "./idle/mount",
  "./auth/mount",
];

describe("package.json exports", () => {
  const conditional = Object.entries(manifest.exports).filter(
    (entry): entry is [string, Conditions] =>
      typeof entry[1] === "object" && !MOUNT_KEYS.includes(entry[0]),
  );

  it("points each mount entry at its prebuilt module, typed by its facade", () => {
    for (const key of MOUNT_KEYS) {
      const ui = key.split("/")[1];
      expect(manifest.exports[key]).toEqual({
        "@bunnery/source": `./lib/${ui}/mount.ts`,
        types: `./dts/${ui}/mount.d.ts`,
        default: `./dist/${ui}/mount/index.js`,
      });
      expect(Object.keys(manifest.exports[key] as Conditions)).toEqual([
        "@bunnery/source",
        "types",
        "default",
      ]);
      expect(existsSync(join(ROOT, "lib", ui, "mount.ts"))).toBe(true);
      expect(existsSync(join(ROOT, "app", ui, "mount.tsx"))).toBe(true);
    }
  });

  it("lists the source condition first, then types, then default, in every entry", () => {
    for (const [, conditions] of conditional) {
      expect(Object.keys(conditions)).toEqual([
        "@bunnery/source",
        "types",
        "default",
      ]);
      expect(conditions["@bunnery/source"]).toBe(conditions.default);
    }
  });

  it("maps every types target to the dts/ mirror of its lib/ source", () => {
    for (const [key, { types, default: source }] of conditional) {
      // `./docs/embed` and its subpaths are the viewer's screens for a host
      // app: TSX source at run time, typed by the declarations
      // `scripts/build-declarations-embed.ts` generates from that source
      // under `dts/app/` (#1297). See consumer-check.json's $comment.
      if (key === "./docs/embed" || key.startsWith("./docs/embed/")) {
        expect(source).toMatch(/^\.\/app\/(?:docs|kit)\//);
        expect(types).toBe(declarationOf(source));
        continue;
      }
      // `./idle/embed` (#1219) is source too, for the host's bundler and
      // React, but typed by its declarations facade `lib/idle/embed.ts`, so
      // the consumer check proves its React peer is scoped to it.
      // So are `./jobs/embed` and `./security/embed` (#1225), each typed by
      // its facade `lib/<ui>/embed.ts`.
      const embed = /^\.\/(idle|jobs|security|auth)\/embed$/.exec(key);
      if (embed !== null) {
        const ui = embed[1]!;
        expect(source).toBe(`./app/${ui}/embed.ts`);
        expect(types).toBe(`./dts/${ui}/embed.d.ts`);
        expect(existsSync(join(ROOT, "lib", ui, "embed.ts"))).toBe(true);
        continue;
      }
      expect(types).toBe(
        source.replace(/^\.\/lib\//, "./dts/").replace(/\.ts$/, ".d.ts"),
      );
    }
  });

  it("points every literal runtime target at a file that exists", () => {
    for (const [key, { default: source }] of conditional) {
      if (key.includes("*")) continue;
      expect(existsSync(join(ROOT, source))).toBe(true);
    }
  });

  // A pattern `./lib/*` maps `lib/multipart` to `lib/multipart.ts`, which does
  // not exist; a directory import works only with its own key.
  it("gives every directory with an index its own key", () => {
    for (const dir of directoryEntries()) {
      expect(manifest.exports[dir]).toBeDefined();
    }
  });

  it("keeps the deep-import patterns and package.json", () => {
    for (const key of [
      "./lib/*.ts",
      "./lib/*.js",
      "./lib/*",
      "./package.json",
    ]) {
      expect(manifest.exports[key]).toBeDefined();
    }
  });

  it("exports each UI's mount stylesheet from its dist/ (embedding.md §4)", () => {
    for (const ui of ["jobs", "security", "docs", "idle"]) {
      expect(manifest.exports[`./${ui}/mount.css`]).toBe(
        `./dist/${ui}/mount.css`,
      );
    }
    expect(manifest.files).toContain("dist");
  });

  it("keeps main on the source and types on the declarations, both published", () => {
    expect(manifest.main).toBe("lib/index.ts");
    expect(manifest.types).toBe("dts/index.d.ts");
    expect(manifest.files).toEqual(expect.arrayContaining(["dts", "lib"]));
  });
});

describe("build-declarations rewrite", () => {
  it("makes relative specifiers explicit and leaves bare ones alone", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bun-ui-dts-"));
    try {
      await mkdir(join(dir, "sub"));
      await writeFile(join(dir, "b.d.ts"), "export type B = 1;\n");
      await writeFile(join(dir, "sub/index.d.ts"), "export type S = 1;\n");
      await writeFile(join(dir, "sub/c.d.ts"), `export * from "..";\n`);
      await writeFile(
        join(dir, "index.d.ts"),
        [
          `export * from "./b";`,
          `export type { S } from "./sub";`,
          `export type T = import("./sub").S;`,
          `export type U = import("./b.js").B;`,
          `import type { FileInfo } from "busboy";`,
          `export type { FileInfo };`,
          ``,
        ].join("\n"),
      );

      expect(await rewrite(dir)).toBe(4);
      expect(await readFile(join(dir, "index.d.ts"), "utf8")).toBe(
        [
          `export * from "./b.js";`,
          `export type { S } from "./sub/index.js";`,
          `export type T = import("./sub/index.js").S;`,
          `export type U = import("./b.js").B;`,
          `import type { FileInfo } from "busboy";`,
          `export type { FileInfo };`,
          ``,
        ].join("\n"),
      );
      expect(await readFile(join(dir, "sub/c.d.ts"), "utf8")).toBe(
        `export * from "../index.js";\n`,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("optional peers behind their own entry", () => {
  /** A package with a root and a `./jobs` subpath that needs an optional peer. */
  const pkg: Manifest = {
    name: "@scope/pkg",
    exports: {
      ".": { types: "./dts/index.d.ts", default: "./lib/index.ts" },
      "./jobs": {
        types: "./dts/jobs/index.d.ts",
        default: "./lib/jobs/index.ts",
      },
      "./lib/*": { types: "./dts/*.d.ts", default: "./lib/*.ts" },
    },
    peerDependencies: { peer: "^1" },
    peerDependenciesMeta: { peer: { optional: true } },
  };
  const at = (path: string) => resolve(ROOT, path);
  const jobsEntry = at("dts/jobs/index.d.ts");
  const jobsModule = at("dts/jobs/module.d.ts");
  const peerImports = new Map([[jobsModule, new Set(["peer"])]]);
  const declared: CheckConfig = {
    entries: [{ spelling: "@scope/pkg/jobs", peers: ["peer"] }],
  };
  const check = (config: CheckConfig, edges: [string, string[]][]): string[] =>
    checkPeerScopes(
      pkg,
      config,
      new Map(edges.map(([from, to]) => [at(from), new Set(to.map(at))])),
      peerImports,
      () => true,
    );

  it("resolves subpaths through exports, patterns included", () => {
    expect(typesTarget(pkg, ".")).toBe(at("dts/index.d.ts"));
    expect(typesTarget(pkg, "./jobs")).toBe(jobsEntry);
    expect(typesTarget(pkg, "./lib/jobs/module")).toBe(jobsModule);
    expect(typesTarget(pkg, "./nope")).toBeNull();
  });

  it("allows the peer behind the entry that declares it", () => {
    expect(
      check(declared, [["dts/jobs/index.d.ts", ["dts/jobs/module.d.ts"]]]),
    ).toEqual([]);
  });

  it("fails when the entry does not declare the peer", () => {
    const problems = check({ entries: [] }, [
      ["dts/jobs/index.d.ts", ["dts/jobs/module.d.ts"]],
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`exports["./jobs"]`);
  });

  it("fails when the root reaches the peer, even if another entry declares it", () => {
    const problems = check(declared, [
      ["dts/index.d.ts", ["dts/jobs/index.d.ts"]],
      ["dts/jobs/index.d.ts", ["dts/jobs/module.d.ts"]],
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`exports["."]`);
  });
});

describe("this package's peers and the browser bundle", () => {
  const optional = new Set(
    Object.entries(manifest.peerDependenciesMeta)
      .filter(([, meta]) => meta.optional)
      .map(([name]) => name),
  );

  // @bunnery/jobs is an optional peer that only `/jobs` (and its `./lib/jobs/*`
  // spellings) may need: the build's `checkPeerScopes` fails a declaration
  // reaching it from any other entry, and the consumer check proves the root
  // and `/jobs/browser` in a consumer without it.
  it("keeps @bunnery/jobs an optional peer, needed by the jobs server entries alone", () => {
    expect(manifest.peerDependencies["@bunnery/jobs"]).toBeDefined();
    expect(optional).toEqual(
      new Set([
        "@bunnery/auth",
        "@bunnery/client",
        "@bunnery/encryption",
        "@bunnery/jobs",
        "@bunnery/security",
        "@tanstack/react-query",
        "@types/bun",
        "better-auth",
        "react",
        "react-dom",
      ]),
    );
    for (const entry of checkConfig.entries ?? []) {
      const jobsServer =
        /^@bunnery\/ui\/(?:lib\/)?jobs(?:\/|$)/.test(entry.spelling) &&
        !/\/(?:browser|mount|embed)(?:\/|$)/.test(entry.spelling);
      const securityServer =
        /^@bunnery\/ui\/(?:lib\/)?security(?:\/|$)/.test(entry.spelling) &&
        !/\/(?:browser|mount|embed)(?:\/|$)/.test(entry.spelling);
      const authServer =
        /^@bunnery\/ui\/(?:lib\/)?auth(?:\/|$)/.test(entry.spelling) &&
        !/\/(?:browser|mount|embed)(?:\/|$)/.test(entry.spelling);
      // The host-React embed entries alone need React (the user's rule of
      // 2026-12-23: every UI ships a prebuilt mount and a host-React embed);
      // the jobs and security apps' source also imports TanStack Query,
      // @bunnery/client and the UI's domain contract (#1225).
      const hostReact = /^@bunnery\/ui\/([a-z]+)\/embed$/.exec(
        entry.spelling,
      )?.[1];
      // The docs viewer's screens, as source for a host's React, import
      // TanStack Query too, on every one of their subpaths (#1297).
      const docsEmbed = /^@bunnery\/ui\/docs\/embed(?:\/|$)/.test(
        entry.spelling,
      );
      const appPeers = (domain: string) =>
        [
          "@bunnery/client",
          domain,
          "@tanstack/react-query",
          "react",
          "react-dom",
        ].sort();
      expect({
        spelling: entry.spelling,
        peers: [...(entry.peers ?? [])].sort(),
      }).toEqual({
        spelling: entry.spelling,
        peers: jobsServer
          ? ["@bunnery/jobs"]
          : securityServer
            ? ["@bunnery/security"]
            : authServer
              ? ["@bunnery/auth", "better-auth"]
              : docsEmbed
                ? ["@tanstack/react-query", "react", "react-dom"]
                : hostReact === "jobs"
                  ? appPeers("@bunnery/jobs")
                  : hostReact === "security"
                    ? appPeers("@bunnery/security")
                    : hostReact === "auth"
                      ? // @bunnery/security for a CAPTCHA: the host imports it
                        // (the `captcha` prop), and the props are typed in it.
                        [
                          "@bunnery/client",
                          "@bunnery/security",
                          "react",
                          "react-dom",
                        ]
                      : hostReact !== undefined
                        ? ["react", "react-dom"]
                        : [],
      });
    }
  });

  // @bunnery/encryption is an optional peer: a mount's `encryptor` is typed
  // by the members the UI calls, and the encryptor loads its own code, so no
  // entry needs the package installed and no declaration names it. One
  // module imports it, `app/kit/servedSend.ts`, the chunk a served page with
  // `encryption` loads at its first request: nothing imports that module
  // but by `import()`, and the server builds the page with the package
  // external when it is not installed.
  it("names @bunnery/encryption nowhere but as a peer, and imports it only in the served page's on-demand chunk", async () => {
    expect(optional.has("@bunnery/encryption")).toBe(true);
    for (const entry of checkConfig.entries ?? []) {
      expect(entry.peers ?? []).not.toContain("@bunnery/encryption");
    }
    const importing: string[] = [];
    const glob = new Bun.Glob("{lib,app}/**/*.{ts,tsx}");
    for await (const file of glob.scan({ cwd: ROOT })) {
      const text = await Bun.file(join(ROOT, file)).text();
      if (
        /from\s+["']@bunnery\/encryption|import\(\s*["']@bunnery\/encryption/.test(
          text,
        )
      )
        importing.push(file);
      if (/from\s+["']\.{1,2}\/(?:kit\/)?servedSend["']/.test(text))
        importing.push(`${file} (a static import of servedSend)`);
    }
    expect(importing).toEqual(["app/kit/servedSend.ts"]);
  });

  it("marks the root and every browser entry browser-safe, and nothing else", () => {
    const entries = (checkConfig.entries ?? []) as {
      /** The specifier a consumer writes. */
      spelling: string;
      /** Optional peers the entry needs. */
      peers?: string[];
      /** Checked as a browser entry (no Bun or Node types in its graph). */
      browser?: boolean;
    }[];
    // The mount entries are browser modules too (embedding.md §3), and so
    // are the host-React embeds (#1219), the docs embed's subpaths among
    // them (#1297).
    const browserSafe = (spelling: string) =>
      /\/(?:browser(?:\/|$)|mount$|embed(?:\/|$))/.test(spelling) ||
      spelling === "@bunnery/ui" ||
      spelling === "@bunnery/ui/lib/index";
    for (const entry of entries) {
      expect({
        spelling: entry.spelling,
        browser: entry.browser ?? false,
      }).toEqual({
        spelling: entry.spelling,
        browser: browserSafe(entry.spelling),
      });
    }
  });

  it("packs bun-jobs beside bun-common in the consumer check", () => {
    const { workspaceDependencies } = checkConfig as CheckConfig & {
      /** Sibling packages the consumer check packs alongside this one. */
      workspaceDependencies?: string[];
    };
    expect(workspaceDependencies).toEqual(
      expect.arrayContaining(["packages/common", "packages/jobs"]),
    );
  });

  // `dist/` holds the prebuilt browser bundles (`dist/jobs/` is the one `jobsUi()` serves); `dts/` is the
  // declarations. A pack must build and publish both.
  it("publishes dist/ as well, and builds both on prepack", () => {
    expect(manifest.files).toEqual(
      expect.arrayContaining(["dist", "dts", "lib"]),
    );
    expect(manifest.scripts.prepack).toContain("scripts/build.ts");
    // The shared `build-declarations.ts` builds `dts/` from `lib/`, and
    // `build-declarations-embed.ts` runs it, then adds the docs embed's
    // declarations and verifies the whole tree (#1297).
    expect(manifest.scripts.prepack).toContain(
      "scripts/build-declarations-embed.ts",
    );
    // `build:types` stands alone: it writes the mount stylesheets the
    // `./<ui>/mount.css` exports name first, since the verify step needs
    // every export target to exist (embedding.md §4).
    expect(manifest.scripts["build:types"]).toBe(
      "bun scripts/build.ts --exports && bun scripts/build-declarations-embed.ts",
    );
  });

  // `app/` is the browser program and `__tests__/` the tests: neither is
  // public, and the app's React/TanStack imports reach `dts/` only through
  // the docs embed's generated declarations (`dts/app/`, below), behind the
  // peers its entries list.
  it("builds declarations from lib/ only", async () => {
    const text = await readFile(join(ROOT, "tsconfig.build.json"), "utf8");
    expect(text).toMatch(/"rootDir"\s*:\s*"\.\/lib"/);
    expect(text).toMatch(/"include"\s*:\s*\[\s*"\.\/lib\/\*\*\/\*"\s*\]/);
  });
});

// #1297: the docs embed's entries run as TSX source, and their types are
// declarations generated from it, so a host's own checker never reads
// @bunnery/ui's source (TS2882 on the screens' CSS imports, TS5097 on `.ts`
// specifiers, under TypeScript 6.0). The consumer check proves them against
// a packed tarball; these hold the generator to its rules on every run.
describe("the docs embed's generated declarations", () => {
  it("generates every embed entry's declaration, free of CSS and source specifiers", async () => {
    const out = await mkdtemp(join(tmpdir(), "ui-embed-test-"));
    try {
      // `lib/` first, as `tsconfig.build.json` emits it, then the embed.
      const lib = Bun.spawnSync({
        cmd: [
          process.execPath,
          emitter().tsc,
          "-p",
          join(ROOT, "tsconfig.build.json"),
          "--outDir",
          out,
          "--declarationMap",
          "false",
          "--pretty",
          "false",
        ],
        cwd: ROOT,
      });
      expect(lib.exitCode, lib.stdout.toString()).toBe(0);
      await rewrite(out);
      const { files } = await emitEmbedDeclarations(out);
      const entries = await embedEntries();
      expect(entries.size).toBe(8);
      for (const source of entries.values()) {
        expect(files).toContain(
          join(out, declarationOf(source).replace(/^\.\/dts\//, "")),
        );
      }
      for (const file of files) {
        expect(file.startsWith(join(out, "app"))).toBe(true);
        expect(existsSync(`${file}.map`)).toBe(true);
      }
      expect(await verifyEmbed(out)).toEqual([]);
      const embed = await readFile(join(out, "app/docs/embed.d.ts"), "utf8");
      expect(embed).not.toContain(".css");
      expect(embed).toContain(
        'export { HttpReference } from "./screens/docs/http/index.js";',
      );
      // A `lib/` module is named at its `dts/` mirror, never copied.
      const unauthorized = await readFile(
        join(out, "app/kit/unauthorized.d.ts"),
        "utf8",
      );
      expect(unauthorized).toContain(
        'from "../../kit/browser/unauthorized.js"',
      );
      expect(existsSync(join(out, "app/lib"))).toBe(false);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 60_000);

  // Negative controls: what the generator removes or rewrites, planted back.
  it("refuses a CSS import, a source specifier and a missing declaration", async () => {
    const out = await mkdtemp(join(tmpdir(), "ui-embed-control-"));
    try {
      await mkdir(join(out, "app/docs"), { recursive: true });
      await writeFile(
        join(out, "app/docs/embed.d.ts"),
        'import "./screens/docs/http/http.css";\nexport type { X } from "../../lib/docs/browser/config.ts";\n',
      );
      const problems = await verifyEmbed(out);
      expect(
        problems.some((p) =>
          p.includes('imports "./screens/docs/http/http.css"'),
        ),
      ).toBe(true);
      expect(
        problems.some((p) => p.includes("names a source, not a declaration")),
      ).toBe(true);
      expect(
        problems.some((p) =>
          p.includes(
            'exports["./docs/embed/router"].types -> ./dts/app/docs/router.d.ts was not generated',
          ),
        ),
      ).toBe(true);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });
});
