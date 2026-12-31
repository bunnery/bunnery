/**
 * Tree shaking: a browser app that imports one small export of
 * `./docs/embed` gets that export, not the viewer.
 *
 * `package.json`'s `sideEffects` is true for the whole package. The audit
 * (2026-11-08, every top-level statement of `lib/` and `app/`) found two
 * kinds of effect at load, both listed:
 *
 * - **stylesheets** (`"**\/*.css"`): the entries import the CSS for its
 *   effect (`import "./screens/docs/http/http.css"`). A bundler that honours
 *   `sideEffects` for bare imports (webpack does) would drop them under
 *   `false`.
 * - **the `./docs/embed` barrel** (`"./app/docs/embed.ts"`): it imports the
 *   docs screens' stylesheets (since #1225 the screens do not, so the jobs
 *   and security embeds bring none), and a module that only re-exports is
 *   skipped, its bare imports with it, unless it is listed.
 * - **the browser entry points** (`"./app/*\/main.tsx"`): each calls
 *   `boot()` at the top level. They are bundled as entry points, which a
 *   bundler always keeps; listed so the field is true for any importer.
 *
 * Everything else at the top level is module-local: React contexts,
 * `Intl` formatters, constant tables, lazy screens, paths computed from
 * `import.meta.dir` in `lib/`.
 *
 * The checks bundle apps with `Bun.build` (browser, minified):
 *
 * - **size**: `isApiError` from `./docs/embed` stays under {@link BOUND} and
 *   carries no React context (`app/docs/context.ts`) and no `Intl` formatter
 *   (`app/kit/components/Tabs.tsx`). Measured 2026-11-08 (Bun
 *   1.4.4-canary.1+11c367163): 645 bytes of JavaScript with the field, 2,135
 *   without it. The negative control removes the field from a copy.
 * - **stylesheets survive**: `HttpReference` and `WsReference` bring their
 *   CSS. Bun keeps a live module's CSS import even under `false` (measured),
 *   so there is no Bun-built negative control for that entry.
 *
 *   Bun also emits every stylesheet the entry reaches, live module or not:
 *   the one-export app carries 10,656 bytes of CSS (the three screens'),
 *   with or without the field (and esbuild 0.27 does the same). Not
 *   asserted either way.
 * - **the entry's effect survives**: an app importing `app/docs/main.tsx`
 *   keeps `boot()`; the negative control lists the stylesheets alone.
 *
 * Bytes are a correctness check here, not a benchmark.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dir, "..");

/** The package's manifest, as published. */
const MANIFEST = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
) as { name: string; files: string[]; sideEffects?: unknown };

/** What `package.json` must list. */
const EFFECTFUL = ["**/*.css", "./app/*/main.tsx", "./app/docs/embed.ts"];

/** The most the one-export app's JavaScript may weigh (measured: 645 bytes; 2,135 without `sideEffects`). */
const BOUND = 1024;

/**
 * Text from modules `isApiError` does not need: a React context. (The tabs'
 * compact count formatter, a second marker until the kit's formatters moved
 * onto the language provider, is no longer made at load, so a build without
 * `sideEffects` drops it too.)
 */
const UNRELATED = ["react.context"];

/** The one-export app. */
const APP = `import { isApiError } from "${MANIFEST.name}/docs/embed";\nexport const isError = (error: unknown) => isApiError(error);\n`;

/** One rule from each screen's stylesheet. */
const CSS = {
  http: ".http-docs-layout",
  schema: ".schema-tree",
  ws: ".ws-docs",
};

/** Text only `app/docs/boot.tsx` carries. */
const BOOT = "The page has no #root element.";

/**
 * Scratch space under the package's `node_modules`, so the package and its
 * dependencies resolve from it. Each app directory gets a `package.json` of
 * its own: without one, the package's own manifest would be the app's
 * package scope, and the import would self-reference the package in place,
 * never the copy.
 */
const WORK = (() => {
  const base = join(ROOT, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  return appDir(mkdtempSync(join(base, "tree-shaking-")));
})();

afterAll(() => rmSync(WORK, { recursive: true, force: true }));

let apps = 0;

/** Makes `dir` an app's package scope; returns it. */
function appDir(dir: string): string {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "tree-shaking-app", private: true }),
  );
  return dir;
}

/**
 * A copy of the package as it is published (its `files`, without the built
 * bundle and declarations) in `node_modules` under a fresh directory, with
 * `sideEffects` replaced (`undefined` removes it). Returns the copy's
 * directory and the app directory: an app written there imports the copy.
 */
function copyPackage(sideEffects: unknown): { app: string; copy: string } {
  const app = appDir(mkdtempSync(join(WORK, "copy-")));
  const copy = join(app, "node_modules", ...MANIFEST.name.split("/"));
  mkdirSync(copy, { recursive: true });
  for (const entry of MANIFEST.files) {
    if (entry === "dts" || entry === "dist") continue;
    if (existsSync(join(ROOT, entry))) {
      cpSync(join(ROOT, entry), join(copy, entry), { recursive: true });
    }
  }
  const manifest: Record<string, unknown> = { ...MANIFEST, sideEffects };
  if (sideEffects === undefined) delete manifest.sideEffects;
  writeFileSync(join(copy, "package.json"), JSON.stringify(manifest));
  return { app, copy };
}

/** Bundles `code`, written in `dir`, as a browser app's production build would: its JavaScript and its CSS. */
async function bundle(
  dir: string,
  code: string,
): Promise<{ js: string; css: string }> {
  const entry = join(dir, `app-${apps++}.ts`);
  writeFileSync(entry, code);
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    minify: true,
    throw: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  let js = "";
  let css = "";
  for (const output of result.outputs) {
    if (output.path.endsWith(".css")) css += await output.text();
    else js += await output.text();
  }
  return { js, css };
}

/**
 * Bundles `code` as {@link bundle} does, with code splitting: every
 * JavaScript output by its path, and the outputs the entry loads at once
 * (itself and what its static imports reach, never a dynamic `import()`).
 */
async function bundleSplit(
  dir: string,
  code: string,
): Promise<{ outputs: Map<string, string>; eager: Set<string> }> {
  const file = join(dir, `app-${apps++}.ts`);
  writeFileSync(file, code);
  const result = await Bun.build({
    entrypoints: [file],
    target: "browser",
    format: "esm",
    minify: true,
    splitting: true,
    throw: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  const outputs = new Map<string, string>();
  let entry = "";
  for (const output of result.outputs) {
    if (output.path.endsWith(".css")) continue;
    const path = output.path.replace(/^\.\//, "");
    outputs.set(path, await output.text());
    if (output.kind === "entry-point") entry = path;
  }
  // The minified output's static imports: `from"./x.js"` and `import"./x.js"`.
  const staticImport = /(?:\bfrom|\bimport)\s*"\.\/([^"]+)"/g;
  const eager = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const path = queue.pop()!;
    if (eager.has(path)) continue;
    eager.add(path);
    for (const match of (outputs.get(path) ?? "").matchAll(staticImport)) {
      queue.push(match[1]!);
    }
  }
  return { outputs, eager };
}

/** What is wrong with the one-export app's JavaScript; empty when nothing is. */
function problems(js: string): string[] {
  const found: string[] = [];
  if (js.length > BOUND) found.push(`${js.length} bytes, over ${BOUND}`);
  for (const text of UNRELATED) {
    if (js.includes(text)) found.push(`contains ${text}`);
  }
  return found;
}

describe("sideEffects", () => {
  it("lists the stylesheets and the entry points", () => {
    expect(MANIFEST.sideEffects).toEqual(EFFECTFUL);
  });

  it("covers every module with an effect at load", async () => {
    // An import for effect must be a stylesheet, and a module making a call
    // at the top level (a line starting with one, as the formatter leaves
    // it) must be an entry point the list names.
    const listed = EFFECTFUL.map((p) => new Bun.Glob(p.replace(/^\.\//, "")));
    const unlisted: string[] = [];
    for (const dir of ["app", "lib"]) {
      for await (const rel of new Bun.Glob(`${dir}/**/*.{ts,tsx}`).scan({
        cwd: ROOT,
      })) {
        const text = await Bun.file(join(ROOT, rel)).text();
        const bare = [...text.matchAll(/^import\s+["']([^"']+)["'];?$/gm)];
        const effect =
          bare.some(([, spec]) => !spec!.endsWith(".css")) ||
          /^[a-z_$][\w$.]*\(/im.test(text);
        if (effect && !listed.some((glob) => glob.match(rel))) {
          unlisted.push(rel);
        }
      }
    }
    expect(unlisted).toEqual([]);
  });
});

describe("one export of ./docs/embed in a browser bundle", () => {
  it("weighs that export, not the viewer", async () => {
    const { js } = await bundle(WORK, APP);
    expect(problems(js)).toEqual([]);
    expect(js).toContain('"ApiError"');
  });

  it("is the same from a copy of the package as published", async () => {
    const { js } = await bundle(copyPackage(MANIFEST.sideEffects).app, APP);
    expect(problems(js)).toEqual([]);
  });

  it("negative control: without sideEffects the check fails", async () => {
    const { js } = await bundle(copyPackage(undefined).app, APP);
    expect(problems(js)).toEqual([
      expect.stringMatching(/bytes, over/),
      ...UNRELATED.map((text) => `contains ${text}`),
    ]);
  });
});

/**
 * A host's side menu built from a UI's sections (embedding.md §2): one
 * export of each `/<ui>/browser` entry, which now also carries the kit's
 * mount contract (`lib/kit/browser/mount.ts`). Measured (bytes with
 * `sideEffects`, without): security 956 / 1,136, jobs 599 / 779, docs
 * 154 / 361; `jobsSectionsFor` 1,110 with (#881, 2026-11-26, Bun
 * 1.4.5-canary.1+862278db7). Without the field, the mount contract's frozen `UI_SHELLS`
 * and the shared default layout stay in. The security row's bound went from
 * 1,024 to 1,100 bytes with the Sessions section (PR-IT5, 2026-12-05):
 * 1,036 bytes measured, the section's own label, path and permission.
 * It went to 1,140 with the Partners section (2026-12-25): 1,108 bytes
 * measured, again that one section's label, path and permission.
 */
const SECTION_ROWS = [
  [
    "security",
    `import { SECURITY_SECTIONS, sectionsFor } from "${MANIFEST.name}/security/browser";\nexport const sections = sectionsFor(SECURITY_SECTIONS, () => true);\n`,
    "Analytics",
    1140,
  ],
  [
    "jobs",
    `import { JOBS_SECTIONS } from "${MANIFEST.name}/jobs/browser";\nexport const sections = JOBS_SECTIONS;\n`,
    "Overview",
    700,
  ],
  [
    "jobs, served (#881)",
    `import { jobsSectionsFor } from "${MANIFEST.name}/jobs/browser";\nexport const menu = (meta: Parameters<typeof jobsSectionsFor>[0]) => jobsSectionsFor(meta, () => true);\n`,
    "Overview",
    1280,
  ],
  [
    "docs",
    `import { DOCS_SECTIONS } from "${MANIFEST.name}/docs/browser";\nexport const sections = DOCS_SECTIONS;\n`,
    "WebSocket API",
    256,
  ],
] as const;

/** Text from modules a sections-only app does not need: `UI_SHELLS`'s `"tabs"`, the default layout's `"center"`. */
const UNRELATED_TO_SECTIONS = ['"tabs"', '"center"'];

/** What is wrong with a sections-only app's JavaScript; empty when nothing is. */
function sectionProblems(js: string, bound: number): string[] {
  const found: string[] = [];
  if (js.length > bound) found.push(`${js.length} bytes, over ${bound}`);
  for (const text of UNRELATED_TO_SECTIONS) {
    if (js.includes(text)) found.push(`contains ${text}`);
  }
  return found;
}

describe("one UI's sections in a browser bundle (a host's side menu)", () => {
  for (const [ui, app, label, bound] of SECTION_ROWS) {
    it(`${ui}: weighs the list, not the mount contract`, async () => {
      const { js } = await bundle(WORK, app);
      expect(sectionProblems(js, bound)).toEqual([]);
      expect(js).toContain(label);
    });

    it(`${ui}: the same from a copy of the package as published`, async () => {
      const { js } = await bundle(copyPackage(MANIFEST.sideEffects).app, app);
      expect(sectionProblems(js, bound)).toEqual([]);
    });

    it(`${ui}: negative control: without sideEffects the check fails`, async () => {
      const { js } = await bundle(copyPackage(undefined).app, app);
      expect(sectionProblems(js, bound)).toEqual([
        expect.stringMatching(/bytes, over/),
        ...UNRELATED_TO_SECTIONS.map((text) => `contains ${text}`),
      ]);
    });
  }
});

/**
 * The mount modules (embedding.md §3): importing one for nothing runs
 * nothing (measured: 0 bytes of JavaScript for each UI), and importing its
 * function brings that UI's app and not another's. Built from the source
 * (`app/<ui>/mount.tsx`), the package's `sideEffects` applying as to any
 * file under it; the negative control builds a copy with the field removed.
 */
const MOUNT_ROWS = [
  ["jobs", "mountJobsUi", "Summoning", "bun-security-ui:break-glass"],
  ["security", "mountSecurityUi", "bun-security-ui:break-glass", "Summoning"],
  ["docs", "mountDocsUi", "WebSocket API", "Summoning"],
  ["idle", "mountIdleTimeout", "Stay signed in", "Summoning"],
  ["auth", "mountAuthUi", "Create your account", "Summoning"],
] as const;

/** A copy of the package's `app/` and `lib/` with its manifest's `sideEffects` set to `sideEffects` (absent for `undefined`); its root. */
function copySources(sideEffects: unknown): string {
  const app = appDir(mkdtempSync(join(WORK, "sources-")));
  const copy = join(app, "node_modules", ...MANIFEST.name.split("/"));
  mkdirSync(copy, { recursive: true });
  for (const entry of ["app", "lib"]) {
    cpSync(join(ROOT, entry), join(copy, entry), { recursive: true });
  }
  const manifest: Record<string, unknown> = { ...MANIFEST, sideEffects };
  if (sideEffects === undefined) delete manifest.sideEffects;
  writeFileSync(join(copy, "package.json"), JSON.stringify(manifest));
  return copy;
}

describe("a mount module in a browser bundle", () => {
  for (const [ui, fn, own, other] of MOUNT_ROWS) {
    const source = join(ROOT, "app", ui, "mount.tsx");

    it(`${ui}: importing it for nothing runs nothing`, async () => {
      const { js } = await bundle(WORK, `import "${source}";\n`);
      expect(js).toBe("");
    });

    it(`${ui}: its function brings its own app, not another UI's`, async () => {
      const { js } = await bundle(
        WORK,
        `import { ${fn} } from "${source}";\nexport const mount = ${fn};\n`,
      );
      expect(js).toContain(own);
      expect(js).not.toContain(other);
    });
  }

  // Measured 2026-12-25 (Bun 1.5.0+9749a871a): 317,067 bytes, React and
  // react-dom included, against 437,427 for the whole `AuthUi`. The other
  // pages are told apart by the better-auth calls only they make: their
  // words are in the language chunks, which this build (no splitting)
  // inlines for every page.
  it("auth: SignInForm alone brings its own page and none of the others", async () => {
    const others = [
      "/sign-up/email",
      "/passkey/update-passkey",
      "/revoke-other-sessions",
      "/organization/get-invitation",
    ];
    const { js, css } = await bundle(
      WORK,
      `import { SignInForm } from "${MANIFEST.name}/auth/embed";\nexport const Form = SignInForm;\n`,
    );
    expect(js).toContain("/sign-in/email");
    for (const other of others) expect(js).not.toContain(other);
    // 332,114 bytes measured 2026-12-25 on Bun 1.5.0+9749a871a, with the
    // kit's translations and theme options grown across batch 2; 339,693
    // with a message for each of better-auth's error codes (counted three
    // times: English and the two pseudo-locales), measured the same day on
    // the same Bun: raised to 345,000, the maintainer's decision, 2026-12-25;
    // 356,943 on develop with `machineTranslation` (its "ahead" English, a
    // lazy chunk that this build, with no splitting, inlines), measured the
    // same day on the same Bun: raised to 360,000, the maintainer's
    // decision, 2026-12-25; 368,231 on batch 3's tree with
    // `machineTranslation`, measured the same day on the same Bun: raised to
    // 372,000, the maintainer's decision, 2026-12-25; 378,580 with "Confirm
    // it's you" (the kit's step-up texts and the pages' own, about 3.1 KB of
    // English counted three times), measured the same day on the same Bun:
    // raised to 383,000, the maintainer's decision, 2026-12-25; 383,937 with
    // the strict typing (the kit's passkey options and step-up answers read
    // field by field, about 4 KB), measured 2026-12-30 on Bun 1.5.0+9749a871a: raised to
    // 385,000, the maintainer's decision, 2026-12-30.
    expect(js.length).toBeLessThan(385_000);
    expect(css).toBe("");
    // The control: the whole UI makes every one of those calls.
    const whole = await bundle(
      WORK,
      `import { AuthUi } from "${MANIFEST.name}/auth/embed";\nexport const Ui = AuthUi;\n`,
    );
    for (const other of others) expect(whole.js).toContain(other);
  });

  // A UI's whole English (for `machineTranslation: "ahead"`) is a dynamic
  // import: a host that bundles with code splitting gets it as a chunk of its
  // own, loaded only in that mode, never with the entry or a chunk the entry
  // imports. The control: a build without splitting inlines it.
  for (const [ui, fn] of [
    ["auth", "SignInForm"],
    ["jobs", "JobsConsole"],
  ] as const) {
    it(`${ui}: ${fn} split keeps the UI's English in a chunk of its own; unsplit, inlined`, async () => {
      const english = JSON.parse(
        readFileSync(join(ROOT, "lib", ui, "english.gen.json"), "utf8"),
      ) as Record<string, string>;
      // A message as only the English chunk writes it: its key, then its English.
      const key = Object.keys(english).find(
        (each) => english[each]!.length > 20,
      )!;
      const marker = `${JSON.stringify(key)}:${JSON.stringify(english[key])}`;
      const code = `import { ${fn} } from "${MANIFEST.name}/${ui}/embed";\nexport const Ui = ${fn};\n`;
      const { outputs, eager } = await bundleSplit(WORK, code);
      const holding = [...outputs]
        .filter(([, text]) => text.includes(marker))
        .map(([path]) => path);
      expect(holding, "the outputs holding the English").toHaveLength(1);
      expect(
        holding.filter((path) => eager.has(path)),
        "the English among what the entry loads at once",
      ).toEqual([]);
      const { js } = await bundle(WORK, code);
      expect(js.includes(marker), "the build without splitting").toBe(true);
    });
  }

  it("negative control: without sideEffects, importing one for nothing keeps its app", async () => {
    const copy = copySources(undefined);
    const { js } = await bundle(
      WORK,
      `import "${join(copy, "app", "jobs", "mount.tsx")}";\n`,
    );
    expect(js.length).toBeGreaterThan(10_000);
  });
});

/**
 * The idle timeout's host-React embed (`./idle/embed`, #1219): one small
 * export (`idleChannelName`) weighs itself and carries no React (measured
 * 81 bytes, 2026-12-23, Bun 1.5.0); the component brings the kit's guard
 * and no stylesheet at all, since a host links the scoped `mount.css` and
 * the kit's unscoped rules must never reach its page. The negative control
 * removes `sideEffects`: the React contexts made at load stay in.
 */
describe("the idle embed in a browser bundle", () => {
  const ONE = `import { idleChannelName } from "${MANIFEST.name}/idle/embed";\nexport const name = idleChannelName("/security/api");\n`;
  /** What is wrong with the one-export app; empty when nothing is. */
  const embedProblems = (js: string): string[] => [
    ...(js.length > 256 ? [`${js.length} bytes, over 256`] : []),
    ...(js.includes("createContext") || js.includes("react.context")
      ? ["contains React"]
      : []),
  ];

  it("one export weighs itself, without React", async () => {
    const { js } = await bundle(WORK, ONE);
    expect(embedProblems(js)).toEqual([]);
    expect(js).toContain("bun-ui:security:idle:");
  });

  it("the same from a copy of the package as published", async () => {
    const { js } = await bundle(copyPackage(MANIFEST.sideEffects).app, ONE);
    expect(embedProblems(js)).toEqual([]);
  });

  it("the component brings the guard and no stylesheet", async () => {
    const { js, css } = await bundle(
      WORK,
      `import { IdleTimeout } from "${MANIFEST.name}/idle/embed";\nexport const Guard = IdleTimeout;\n`,
    );
    expect(js).toContain("Stay signed in");
    expect(css).toBe("");
  });

  it("negative control: without sideEffects the one-export check fails", async () => {
    const { js } = await bundle(copyPackage(undefined).app, ONE);
    expect(embedProblems(js)).toEqual([
      expect.stringMatching(/bytes, over 256/),
      "contains React",
    ]);
  });
});

/**
 * The jobs, security and sign-in UIs' host-React embeds (`./jobs/embed`,
 * `./security/embed`, #1225, and `./auth/embed`): imported for nothing they run nothing
 * (measured: 0 bytes, 2026-12-24, Bun 1.5.0); the component brings its own
 * app, not the other UI's, and no stylesheet at all, the docs screens'
 * included, since a host links the scoped `mount.css` and the unscoped
 * rules must never reach its page. The negative controls: without
 * `sideEffects`, importing one for nothing keeps its app; and the
 * `./docs/embed` barrel, which does import the screens' stylesheets, shows
 * the stylesheet check can see one.
 */
const EMBED_ROWS = [
  ["jobs", "JobsConsole", "Summoning", "bun-security-ui:break-glass"],
  ["security", "SecurityConsole", "bun-security-ui:break-glass", "Summoning"],
  ["auth", "AuthUi", "Create your account", "Summoning"],
] as const;

describe("a UI's host-React embed in a browser bundle", () => {
  for (const [ui, component, own, other] of EMBED_ROWS) {
    it(`${ui}: importing it for nothing runs nothing`, async () => {
      const { js, css } = await bundle(
        WORK,
        `import "${MANIFEST.name}/${ui}/embed";\n`,
      );
      expect(js).toBe("");
      expect(css).toBe("");
    });

    it(`${ui}: its component brings its own app and no stylesheet`, async () => {
      const { js, css } = await bundle(
        WORK,
        `import { ${component} } from "${MANIFEST.name}/${ui}/embed";\nexport const Console = ${component};\n`,
      );
      expect(js).toContain(own);
      expect(js).not.toContain(other);
      expect(css).toBe("");
    });
  }

  it("negative control: without sideEffects, importing one for nothing keeps its app", async () => {
    const copy = copySources(undefined);
    const { js } = await bundle(
      WORK,
      `import "${join(copy, "app", "jobs", "embed.ts")}";\n`,
    );
    expect(js.length).toBeGreaterThan(10_000);
  });

  it("negative control: the docs barrel's screen brings the stylesheets it imports", async () => {
    const { css } = await bundle(
      WORK,
      `import { HttpReference } from "${MANIFEST.name}/docs/embed";\nexport const Screen = HttpReference;\n`,
    );
    expect(css).toContain(CSS.http);
  });
});

describe("the listed effects survive tree shaking", () => {
  it("a screen brings its stylesheets", async () => {
    const http = await bundle(
      WORK,
      `import { HttpReference } from "${MANIFEST.name}/docs/embed";\nexport const Screen = HttpReference;\n`,
    );
    expect(http.css).toContain(CSS.http);
    expect(http.css).toContain(CSS.schema);
    const ws = await bundle(
      WORK,
      `import { WsReference } from "${MANIFEST.name}/docs/embed";\nexport const Screen = WsReference;\n`,
    );
    expect(ws.css).toContain(CSS.ws);
  });

  it("an app importing the browser entry point boots the viewer", async () => {
    const real = await bundle(
      WORK,
      `import ${JSON.stringify(join(ROOT, "app", "docs", "main.tsx"))};\n`,
    );
    expect(real.js).toContain(BOOT);
    const { app, copy } = copyPackage(MANIFEST.sideEffects);
    const copied = await bundle(
      app,
      `import ${JSON.stringify(join(copy, "app", "docs", "main.tsx"))};\n`,
    );
    expect(copied.js).toContain(BOOT);
  });

  it("negative control: with the stylesheets alone listed, boot() is dropped", async () => {
    const { app, copy } = copyPackage(["**/*.css"]);
    const { js } = await bundle(
      app,
      `import ${JSON.stringify(join(copy, "app", "docs", "main.tsx"))};\n`,
    );
    expect(js).not.toContain(BOOT);
  });
});

/**
 * `securityStepUpUrl` (#966) is pure and browser-safe, so the browser entry
 * `/security/browser` exports it: a browser app importing it from there gets
 * the kit's path rule and @bunnery/contract's `ConfigError` (the class @bunnery/common
 * re-exports), nothing else of the entry or of @bunnery/contract. Measured 753
 * bytes from `/security/browser` and from the module's own `./lib/*`
 * spelling alike (2026-12-03, Bun 1.4.5-canary.1+862278db7). `/security`
 * itself is the server entry (`securityUi()`, @bunnery/common's root): the
 * negative control, the same export from it, fails a browser build on
 * @bunnery/common's `node:` imports.
 */
describe("securityStepUpUrl in a browser bundle", () => {
  /** An app taking the step-up page's URL from `spelling`. */
  const stepUpApp = (spelling: string) =>
    `import { securityStepUpUrl } from "${MANIFEST.name}/${spelling}";\nexport const page = securityStepUpUrl("/admin/security/");\n`;
  /** Text no browser module of this export may carry. */
  const SERVER = [
    "node:",
    "bun:",
    "BunRouter",
    "createSecurityApi",
    "securityUi",
  ];
  /** The most its JavaScript may weigh (measured: 753 bytes, from either spelling). */
  const STEP_UP_BOUND = 1024;

  /** What is wrong with the app's JavaScript; empty when nothing is. */
  function stepUpProblems(js: string): string[] {
    const found = SERVER.filter((text) => js.includes(text)).map(
      (text) => `contains ${text}`,
    );
    if (js.length > STEP_UP_BOUND) {
      found.push(`${js.length} bytes, over ${STEP_UP_BOUND}`);
    }
    if (!js.includes("/step-up")) found.push("no /step-up");
    if (!js.includes('"ConfigError"')) found.push("no ConfigError");
    return found;
  }

  it("from /security/browser, weighs the path rule and ConfigError, and nothing server-only", async () => {
    const { js } = await bundle(WORK, stepUpApp("security/browser"));
    expect(stepUpProblems(js)).toEqual([]);
  });

  it("is the same from a copy of the package as published", async () => {
    const { js } = await bundle(
      copyPackage(MANIFEST.sideEffects).app,
      stepUpApp("security/browser"),
    );
    expect(stepUpProblems(js)).toEqual([]);
  });

  it("is the same from the module's own spelling", async () => {
    const { js } = await bundle(WORK, stepUpApp("lib/security/stepUpUrl"));
    expect(stepUpProblems(js)).toEqual([]);
  });

  it("negative control: from the server entry /security, the browser build fails", async () => {
    const error = await bundle(WORK, stepUpApp("security")).then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(AggregateError);
    expect(String((error as AggregateError).errors)).toContain("node:");
  });
});

/**
 * The languages: English is in the code, and every other language is a
 * chunk of its own, loaded only by a page shown in it. So an app importing
 * one kit component with the language provider carries no language at all,
 * and a page's built-in languages stay out of its entry, each in its own
 * chunk. Found by marker strings only a language's messages carry: the
 * pseudo-locale's bracket in the UIs, a French word in the fixture page.
 */
describe("the languages in a browser bundle", () => {
  /** The outputs of building `entry` with splitting, as the UIs are built: each file's name and text. */
  async function split(entry: string): Promise<Map<string, string>> {
    const result = await Bun.build({
      entrypoints: [entry],
      target: "browser",
      format: "esm",
      minify: true,
      splitting: true,
      throw: false,
      naming: { chunk: "[name]-[hash].[ext]" },
      define: { "process.env.NODE_ENV": '"production"' },
    });
    if (!result.success) throw new AggregateError(result.logs, "bundle failed");
    const files = new Map<string, string>();
    for (const output of result.outputs) {
      if (output.path.endsWith(".js")) {
        files.set(
          (output.kind === "entry-point" ? "entry:" : "") +
            output.path.split("/").pop()!,
          await output.text(),
        );
      }
    }
    return files;
  }

  /** Where `marker` appears outside the chunk named `locale.<tag>-…`. */
  function strayMarker(
    files: Map<string, string>,
    marker: string,
    tag: string,
  ): string[] {
    const found: string[] = [];
    let inChunk = false;
    for (const [name, text] of files) {
      if (!text.includes(marker)) continue;
      if (name.startsWith(`locale.${tag}-`)) inChunk = true;
      else found.push(`${marker} in ${name}`);
    }
    if (!inChunk) found.push(`${marker} not in the ${tag} chunk`);
    return found;
  }

  const FIXTURE = join(
    ROOT,
    "__tests__",
    "kit",
    "server",
    "fixtures",
    "locales-app",
  );

  it("an app importing one kit component with the provider carries no language", async () => {
    const entry = join(WORK, `app-${apps++}.tsx`);
    writeFileSync(
      entry,
      `import { I18nProvider } from "${ROOT}/app/kit/i18n/provider";\nimport { LocalePicker } from "${ROOT}/app/kit/i18n/LocalePicker";\nexport const Picker = () => <I18nProvider><LocalePicker /></I18nProvider>;\n`,
    );
    const files = await split(entry);
    expect(
      [...files.keys()].filter((name) => name.includes("locale.")),
    ).toEqual([]);
    for (const text of files.values()) expect(text).not.toContain("⟦");
  });

  it("a UI's build keeps each built-in language out of its entry, in its own chunk", async () => {
    const files = await split(join(ROOT, "app", "jobs", "main.tsx"));
    expect(strayMarker(files, "⟦", "en-XA")).toEqual([]);
  });

  it("a page's French is in its French chunk alone", async () => {
    const files = await split(join(FIXTURE, "entry.ts"));
    expect(strayMarker(files, "fixture-french-marker", "fr")).toEqual([]);
  });

  it("negative control: the French imported statically lands in the entry, and the check fails", async () => {
    const files = await split(join(FIXTURE, "entry-static.ts"));
    expect(strayMarker(files, "fixture-french-marker", "fr")).not.toEqual([]);
  });
});

/**
 * A host page's return-address check from `/auth/browser`: one export,
 * without the field rules beside it in the entry. Measured 981 bytes
 * (2026-12-24, Bun 1.5.0+9749a871a); the field rules alone weigh about
 * 2.5 kB and name `"multiselect"`. Their modules do nothing at load, so Bun
 * drops them with or without the field; the negative control plants a
 * statement in the field rules' module, which only `sideEffects` drops.
 */
describe("the sign-in pages' return-address check in a browser bundle", () => {
  const APP_AUTH = `import { safeReturnTo } from "${MANIFEST.name}/auth/browser";\nexport const next = safeReturnTo("/billing", { origin: "https://app.example.com", basePath: "/auth", fallback: "/" });\n`;
  const AUTH_BOUND = 1200;
  const PLANT = "planted-in-the-field-rules";
  /** What is wrong with it; empty when nothing is. */
  const authProblems = (js: string): string[] => [
    ...(js.length > AUTH_BOUND
      ? [`${js.length} bytes, over ${AUTH_BOUND}`]
      : []),
    ...(js.includes('"multiselect"') ? ['contains "multiselect"'] : []),
    ...(js.includes(PLANT) ? [`contains ${PLANT}`] : []),
  ];
  /** A copy of the package with a statement planted in the field rules' module. */
  const planted = (sideEffects: unknown): string => {
    const { app, copy } = copyPackage(sideEffects);
    const file = join(copy, "lib", "auth", "browser", "checkField.ts");
    writeFileSync(
      file,
      `${readFileSync(file, "utf8")}\n(globalThis as Record<string, unknown>).planted = "${PLANT}";\n`,
    );
    return app;
  };

  it("weighs the path rule, not the field rules", async () => {
    const { js } = await bundle(WORK, APP_AUTH);
    expect(authProblems(js)).toEqual([]);
    expect(js).toContain("sign-in");
  });

  it("drops a statement planted in the field rules, with the package's sideEffects", async () => {
    const { js } = await bundle(planted(MANIFEST.sideEffects), APP_AUTH);
    expect(authProblems(js)).toEqual([]);
  });

  it("negative control: without sideEffects the planted statement stays", async () => {
    const { js } = await bundle(planted(undefined), APP_AUTH);
    // Without the field, the generated message table's frozen data stays
    // too, so the size may fail as well; the plant is what this control is for.
    expect(authProblems(js)).toContain(`contains ${PLANT}`);
  });
});
