/**
 * The apps' styles, read as text (no DOM): two tripwires every UI shares.
 *
 * - **Every custom property a stylesheet reads is declared** somewhere in
 *   `app/**\/*.css`, or is one the kit sets from script. The security app
 *   read `--color-text-muted`, `--color-danger` and `--color-warning`, which
 *   no token file declares, so their `inherit` fallback always won and
 *   "muted" text was not muted.
 * - **Every page title is a kit title**: an `<h1>` carries `screen-title`
 *   (or the bootstrap and error screens' own, or the sign-in card's). A bare `<h1>` falls back to
 *   the browser's 2em with 0.67em margins, which put about 140px of space
 *   above every security screen.
 *
 * Each with its negative control.
 */
import { Glob } from "bun";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { MOUNT_REM_PROPERTY } from "../../../lib/kit/scopeCss";

/** The package's `app/`. */
const APP = join(import.meta.dir, "..", "..", "..", "app");

/**
 * The custom properties the kit sets from script and does not declare in CSS
 * (`--content-max-width`, which `app/kit/layout.ts` also sets, has its default
 * in `tokens.css`; `--leave-from`, which `app/kit/components/reveal.ts` sets
 * on a leaving copy, has its fallback where base.css reads it).
 */
const SET_BY_SCRIPT = new Set([
  MOUNT_REM_PROPERTY,
  // reveal.ts's LEAVE_FROM_PROPERTY; that module is DOM code, not imported here.
  "--leave-from",
]);

/** The `<h1>` classes a page title may carry. */
const TITLE_CLASSES = [
  "screen-title",
  "bootstrap-title",
  "error-view-title",
  // The sign-in pages' card title (auth.css), sized for the card.
  "auth-title",
];

/** Every file under `app/` matching `pattern`, with its text. */
async function read(
  pattern: string,
): Promise<{ path: string; text: string }[]> {
  const out: { path: string; text: string }[] = [];
  for await (const path of new Glob(pattern).scan({ cwd: APP })) {
    out.push({ path, text: await Bun.file(join(APP, path)).text() });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** The custom properties `css` reads with `var()`. */
function used(css: string): string[] {
  return [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]!);
}

/** The custom properties `css` declares. */
function declared(css: string): string[] {
  return [...css.matchAll(/(?:^|[{;\s])(--[\w-]+)\s*:/g)].map((m) => m[1]!);
}

/** `file: --name` for every property read and never declared. */
function undeclared(
  files: readonly { path: string; text: string }[],
): string[] {
  const known = new Set<string>(SET_BY_SCRIPT);
  for (const file of files)
    for (const name of declared(file.text)) known.add(name);
  const out: string[] = [];
  for (const file of files) {
    for (const name of new Set(used(file.text))) {
      if (!known.has(name)) out.push(`${file.path}: ${name}`);
    }
  }
  return out;
}

/** `file:line` for every `<h1>` without a title class. */
function bareTitles(
  files: readonly { path: string; text: string }[],
): string[] {
  const out: string[] = [];
  for (const file of files) {
    for (const match of file.text.matchAll(/<h1\b[^>]*>/g)) {
      const className = /className="([^"]*)"/.exec(match[0])?.[1] ?? "";
      if (TITLE_CLASSES.some((name) => className.split(/\s+/).includes(name)))
        continue;
      const line = file.text.slice(0, match.index).split("\n").length;
      out.push(`${file.path}:${line}`);
    }
  }
  return out;
}

describe("the apps' stylesheets", () => {
  it("read only custom properties that are declared, or set by the kit's script", async () => {
    expect(undeclared(await read("**/*.css"))).toEqual([]);
  });

  it("negative control: a property no file declares is found", async () => {
    const files = await read("**/*.css");
    const planted = [
      ...files,
      {
        path: "planted.css",
        text: ".x { color: var(--color-text-muted, inherit); }",
      },
    ];
    expect(undeclared(planted)).toEqual(["planted.css: --color-text-muted"]);
  });
});

describe("the apps' page titles", () => {
  it("every <h1> carries a kit title class", async () => {
    expect(bareTitles(await read("**/*.tsx"))).toEqual([]);
  });

  it("negative control: a bare <h1>, and one with another class, are found", () => {
    expect(
      bareTitles([
        {
          path: "planted.tsx",
          text: '<h1>Bans</h1>\n<h1 className="screen-title">Ok</h1>\n<h1 className="big">No</h1>',
        },
      ]),
    ).toEqual(["planted.tsx:1", "planted.tsx:3"]);
  });
});
