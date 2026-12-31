/**
 * Entry isolation: what each entry loads at run time.
 *
 * Every literal `exports` key is walked through its static import graph in
 * `lib/` (`Bun.Transpiler.scanImports`, so type-only imports, which never
 * load, are not followed), and the `@bunnery/*` packages it reaches are
 * held against {@link ALLOWED}. A UI's domain package is an optional peer
 * that only that UI's server entry may reach (plan `docs/plans/bun-ui` §4.3):
 * an app mounting another UI, or importing the root, must load without it.
 * The browser entries must also reach no `node:*` or `bun` module.
 *
 * The consumer check proves the same against the packed tarball, per PR;
 * this holds it on every `bun test`, in milliseconds.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dir, "..");

/** The jobs UI's server entries: @bunnery/common, and its own domain package. */
const JOBS = ["@bunnery/common", "@bunnery/i18n", "@bunnery/jobs"] as const;

/** The docs viewer's server entries: @bunnery/common alone (no peer). */
const DOCS = ["@bunnery/common", "@bunnery/i18n"] as const;

/**
 * The security UI's server entries: @bunnery/common, @bunnery/contract (the
 * `ConfigError` `securityStepUpUrl` throws, #966), and its own domain package
 * (its contract's constants).
 */
const SECURITY = [
  "@bunnery/common",
  "@bunnery/contract",
  "@bunnery/i18n",
  "@bunnery/security",
] as const;

/**
 * The security UI's browser entries: @bunnery/contract alone, for the
 * `ConfigError` `securityStepUpUrl` throws (@bunnery/common re-exports the class).
 */
const SECURITY_BROWSER = ["@bunnery/contract", "@bunnery/i18n"] as const;

/**
 * What every UI's browser side loads for its language: @bunnery/i18n, the
 * message layer, dependency-free and browser-safe (the kit's
 * `lib/kit/browser/i18n` and `app/kit/i18n` re-export it).
 */
const I18N = ["@bunnery/i18n"] as const;

/**
 * What a UI's app source loads beside its language: @bunnery/contract, for
 * `parseJson` and `readError` (the dependency-free core, browser-safe), with
 * @bunnery/i18n.
 */
const APP = ["@bunnery/contract", "@bunnery/i18n"] as const;

/**
 * The sign-in pages' server entries: @bunnery/common, @bunnery/auth (an
 * optional peer), and @bunnery/i18n, the kit's message layer.
 */
const AUTH = ["@bunnery/auth", "@bunnery/common", "@bunnery/i18n"] as const;

/** The `@bunnery/*` packages each entry may load at run time. */
const ALLOWED: Record<string, readonly string[]> = {
  ".": [],
  "./lib": [],
  "./jobs": JOBS,
  "./lib/jobs": JOBS,
  "./jobs/browser": I18N,
  "./lib/jobs/browser": I18N,
  "./docs": DOCS,
  "./lib/docs": DOCS,
  "./docs/hosted": DOCS,
  "./docs/browser": I18N,
  "./lib/docs/browser": I18N,
  "./security": SECURITY,
  "./lib/security": SECURITY,
  // @bunnery/contract's `ConfigError`, which `securityStepUpUrl` throws (#966):
  // the dependency-free core, browser-safe; @bunnery/common stays out.
  "./security/browser": SECURITY_BROWSER,
  "./lib/security/browser": SECURITY_BROWSER,
  "./auth": AUTH,
  "./lib/auth": AUTH,
  "./auth/browser": I18N,
  "./lib/auth/browser": I18N,
  "./docs/embed": APP,
  "./docs/embed/routing": [],
  "./docs/embed/router": APP,
  "./docs/embed/context": [],
  "./docs/embed/permissions": [],
  "./docs/embed/client": ["@bunnery/contract"],
  "./docs/embed/errors": [],
  "./docs/embed/unauthorized": [],
  // The mount modules (embedding.md §3), walked from their source: what
  // each app imports, every one browser-safe (@bunnery/jobs' and @bunnery/security's
  // contract entries, @bunnery/client, the package's own `./docs/embed`).
  "./jobs/mount": [
    "@bunnery/client",
    "@bunnery/contract",
    "@bunnery/i18n",
    "@bunnery/jobs",
    "@bunnery/ui",
  ],
  "./security/mount": [
    "@bunnery/client",
    "@bunnery/contract",
    "@bunnery/i18n",
    "@bunnery/security",
    "@bunnery/ui",
  ],
  "./docs/mount": APP,
  // The idle timeout over a host's page (#1219): the kit and its message layer.
  "./idle/mount": APP,
  // Its host-React embed: the kit's source and its message layer (React is the host's).
  "./idle/embed": APP,
  // The jobs and security UIs' host-React embeds (#1225): the same app
  // source as their mounts, so the same browser-safe packages (React and
  // TanStack Query are the host's, and not `@bunnery/*`).
  "./jobs/embed": [
    "@bunnery/client",
    "@bunnery/contract",
    "@bunnery/i18n",
    "@bunnery/jobs",
    "@bunnery/ui",
  ],
  "./security/embed": [
    "@bunnery/client",
    "@bunnery/contract",
    "@bunnery/i18n",
    "@bunnery/security",
    "@bunnery/ui",
  ],
  // The sign-in pages' mount and host-React embed: the pages' source, which
  // calls better-auth through @bunnery/client alone. The mount's CAPTCHA
  // widgets are @bunnery/security's browser entry, each provider a lazy
  // chunk bundled in; the embed's host imports its own, so the embed's
  // source names no domain package.
  "./auth/mount": [
    "@bunnery/client",
    "@bunnery/contract",
    "@bunnery/i18n",
    "@bunnery/security",
    "@bunnery/ui",
  ],
  "./auth/embed": [
    "@bunnery/client",
    "@bunnery/contract",
    "@bunnery/i18n",
    "@bunnery/ui",
  ],
};

/**
 * Where a mount entry's run-time graph starts: its app source. Its `default`
 * is the prebuilt module in `dist/`, which the repository does not keep.
 */
const MOUNT_SOURCES: Record<string, string> = {
  "./jobs/mount": "app/jobs/mount.tsx",
  "./security/mount": "app/security/mount.tsx",
  "./docs/mount": "app/docs/mount.tsx",
  "./idle/mount": "app/idle/mount.tsx",
  "./auth/mount": "app/auth/mount.tsx",
};

/**
 * Entries that must load without TanStack Query: their consumer-check row
 * lists no `@tanstack/react-query` peer (the sign-in pages and the idle
 * timeout hold no queries), and their mounts bundle none. An `@bunnery/ui/…`
 * self-reference is followed into its file, so a screen reached that way
 * counts too: the sign-in embed once took the docs viewer's router by its
 * name, and with it the docs screens' error boundary, which reads TanStack
 * Query's client.
 */
const QUERY_FREE = new Set([
  "./auth/embed",
  "./auth/mount",
  "./idle/embed",
  "./idle/mount",
]);

/** Entries a browser bundle may import: no Node or Bun built-in either. */
const BROWSER = new Set(
  Object.keys(ALLOWED).filter(
    (key) =>
      key === "." ||
      key === "./lib" ||
      key.endsWith("/browser") ||
      key.endsWith("/mount") ||
      key.startsWith("./docs/embed") ||
      key.endsWith("/embed"),
  ),
);

const manifest = (await Bun.file(join(ROOT, "package.json")).json()) as {
  exports: Record<string, string | { default: string }>;
};

/** Every literal (pattern-free) `exports` key with its run-time target. */
const ENTRIES = Object.entries(manifest.exports).flatMap(([key, value]) =>
  typeof value === "object" && !key.includes("*")
    ? [[key, join(ROOT, MOUNT_SOURCES[key] ?? value.default)] as const]
    : [],
);

const transpilers = {
  ts: new Bun.Transpiler({ loader: "ts" }),
  tsx: new Bun.Transpiler({ loader: "tsx" }),
};

/** Files the walk reads: source modules (a stylesheet import is a leaf). */
const SOURCE = /\.tsx?$/;

/** Resolves a relative specifier as Bun would for a `.ts` source tree. */
function resolveRelative(from: string, specifier: string): string {
  const base = resolve(dirname(from), specifier);
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base.replace(/\.js$/, "")}.ts`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  throw new Error(
    `${relative(ROOT, from)}: cannot resolve ${JSON.stringify(specifier)}`,
  );
}

/** The package a bare specifier names (`@scope/name` or `name`), or the built-in itself. */
function packageOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/** The file an `@bunnery/ui/…` self-reference loads: its literal `exports` key's target. */
function resolveSelf(specifier: string): string | undefined {
  const value = manifest.exports[`.${specifier.slice("@bunnery/ui".length)}`];
  return typeof value === "object" ? join(ROOT, value.default) : undefined;
}

/** What an entry file loads at run time: every bare specifier, by package. */
function reach(
  entry: string,
  read: (path: string) => string = (path) => readFileSync(path, "utf8"),
): Set<string> {
  const found = new Set<string>();
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file) || !SOURCE.test(file)) continue;
    seen.add(file);
    const transpiler = file.endsWith(".tsx") ? transpilers.tsx : transpilers.ts;
    for (const { path } of transpiler.scanImports(read(file))) {
      if (path.startsWith(".")) queue.push(resolveRelative(file, path));
      else {
        found.add(packageOf(path));
        const self = packageOf(path) === "@bunnery/ui" && resolveSelf(path);
        if (self) queue.push(self);
      }
    }
  }
  return found;
}

/** The problems with one entry's reach: a domain package or built-in it may not load. */
function problems(key: string, reached: Set<string>): string[] {
  const allowed = new Set(ALLOWED[key] ?? []);
  const out: string[] = [];
  for (const name of [...reached].sort()) {
    if (name.startsWith("@bunnery/") && !allowed.has(name)) {
      out.push(`exports["${key}"] loads ${name}`);
    }
    if (QUERY_FREE.has(key) && name === "@tanstack/react-query") {
      out.push(`exports["${key}"] loads @tanstack/react-query`);
    }
    if (
      BROWSER.has(key) &&
      (name.startsWith("node:") || name === "bun" || name.startsWith("bun:"))
    ) {
      out.push(`exports["${key}"] (browser-safe) loads ${name}`);
    }
  }
  return out;
}

describe("entry isolation", () => {
  it("has a row for every literal exports key", () => {
    expect(ENTRIES.map(([key]) => key).sort()).toEqual(
      Object.keys(ALLOWED).sort(),
    );
  });

  for (const [key, file] of ENTRIES) {
    it(`${key} loads only what it may`, () => {
      expect(problems(key, reach(file))).toEqual([]);
    });
  }

  it("reaches the jobs UI's peer from ./jobs, so the walk follows imports", () => {
    const jobs = ENTRIES.find(([key]) => key === "./jobs")![1];
    expect(reach(jobs).has("@bunnery/jobs")).toBe(true);
  });

  it("walks the embed's TSX and reaches React from it", () => {
    const embed = ENTRIES.find(([key]) => key === "./docs/embed")![1];
    expect(reach(embed).has("react")).toBe(true);
  });

  // The negative control: a domain import planted in the shared kit (the
  // mistake plan D7 guards against) is named on every entry that loads it.
  it("names the entries a domain import planted in lib/kit reaches", () => {
    const kit = join(ROOT, "lib", "kit", "browser", "shared.ts");
    const planted = (path: string) =>
      readFileSync(path, "utf8") +
      (path === kit ? `\nimport "@bunnery/jobs";\n` : "");
    const found = ENTRIES.flatMap(([key, file]) =>
      problems(key, reach(file, planted)),
    );
    expect(found).toContain(`exports["."] loads @bunnery/jobs`);
    expect(found).toContain(`exports["./lib"] loads @bunnery/jobs`);
    expect(found).toContain(`exports["./docs"] loads @bunnery/jobs`);
    expect(found).not.toContain(`exports["./jobs"] loads @bunnery/jobs`);
  });

  it("negative control: names a Node built-in or a server package reached from a mount entry", () => {
    const mount = join(ROOT, "app", "jobs", "mountApp.tsx");
    const planted = (path: string) =>
      readFileSync(path, "utf8") +
      (path === mount
        ? `\nimport "node:path";\nimport "@bunnery/common";\n`
        : "");
    const file = ENTRIES.find(([key]) => key === "./jobs/mount")![1];
    expect(problems("./jobs/mount", reach(file, planted))).toEqual([
      `exports["./jobs/mount"] loads @bunnery/common`,
      `exports["./jobs/mount"] (browser-safe) loads node:path`,
    ]);
  });

  it("reaches bun-contract from ./security/browser, so its row is in use", () => {
    for (const key of ["./security/browser", "./lib/security/browser"]) {
      const file = ENTRIES.find(([entry]) => entry === key)![1];
      expect(reach(file).has("@bunnery/contract")).toBe(true);
    }
  });

  // The negative control for the security browser rows: @bunnery/contract is
  // allowed there, @bunnery/common (which `/security` loads) is not.
  it("negative control: names bun-common reached from ./security/browser", () => {
    const browser = ENTRIES.find(([key]) => key === "./security/browser")![1];
    const planted = (path: string) =>
      readFileSync(path, "utf8") +
      (path === browser ? `\nimport "@bunnery/common/lib/errors";\n` : "");
    for (const key of ["./security/browser", "./lib/security/browser"]) {
      const file = ENTRIES.find(([entry]) => entry === key)![1];
      expect(problems(key, reach(file, planted))).toEqual([
        `exports["${key}"] loads @bunnery/common`,
      ]);
    }
  });

  // The negative controls for QUERY_FREE: TanStack Query planted in the
  // kit's router, and the docs viewer's router taken by its package name,
  // as the sign-in pages once did.
  it("negative control: names TanStack Query reached from the sign-in and idle entries", () => {
    const router = join(ROOT, "app", "kit", "router.tsx");
    const planted = (path: string) =>
      readFileSync(path, "utf8") +
      (path === router ? `\nimport "@tanstack/react-query";\n` : "");
    const found = ENTRIES.flatMap(([key, file]) =>
      problems(key, reach(file, planted)),
    );
    expect(found).toContain(
      `exports["./auth/embed"] loads @tanstack/react-query`,
    );
    expect(found).toContain(
      `exports["./auth/mount"] loads @tanstack/react-query`,
    );
    expect(found.join("\n")).not.toContain("./jobs/embed");
  });

  it("negative control: follows an @bunnery/ui self-reference into its file", () => {
    const authRouter = join(ROOT, "app", "auth", "router.tsx");
    const planted = (path: string) =>
      readFileSync(path, "utf8") +
      (path === authRouter
        ? `\nexport { Routes as DocsRoutes } from "@bunnery/ui/docs/embed/router";\n`
        : "");
    const file = ENTRIES.find(([key]) => key === "./auth/embed")![1];
    expect(problems("./auth/embed", reach(file, planted))).toEqual([
      `exports["./auth/embed"] loads @tanstack/react-query`,
    ]);
  });

  it("names a Node built-in reached from a browser entry", () => {
    const browser = ENTRIES.find(([key]) => key === "./jobs/browser")![1];
    const planted = (path: string) =>
      readFileSync(path, "utf8") +
      (path === browser ? `\nimport "node:fs";\n` : "");
    expect(problems("./jobs/browser", reach(browser, planted))).toEqual([
      `exports["./jobs/browser"] (browser-safe) loads node:fs`,
    ]);
  });
});
