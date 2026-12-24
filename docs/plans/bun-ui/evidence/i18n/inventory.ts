/**
 * The localisation inventory of @bunnery/ui (plan `../../i18n.md` §2): how
 * much text each UI and the kit show, in which forms, and what the server
 * sends that a person reads. Read-only: it parses `packages/ui/app/**` with
 * TypeScript's parser (the repo's `typescript` 6) and greps the CSS and the
 * APIs' problem tables. Run from the repository root:
 *
 *   bun docs/plans/bun-ui/evidence/i18n/inventory.ts
 *
 * The counts are a heuristic, said where it guesses: a JSX text node and a
 * visible attribute (`title`, `placeholder`, `aria-label`, `*Label`, …) are
 * certain; "prose" is any other string or template literal that reads as
 * words (two words, or one capitalised word) outside imports, types, class
 * names, comparisons and the calls that take code, which over- and
 * under-counts a little both ways.
 */
import { join, relative } from "node:path";
import ts from "typescript";

const REPO = join(import.meta.dir, "../../../../..");
const UI = join(REPO, "packages/ui");
const AREAS = ["jobs", "security", "docs", "idle", "kit"] as const;
type Area = (typeof AREAS)[number];

/** Attributes whose string a person reads (or hears, for a screen reader). */
const VISIBLE_ATTR =
  /^(title|placeholder|alt|label|aria-label|aria-description|aria-valuetext|aria-roledescription|aria-placeholder|summary|description|heading|hint|help|message|caption|tooltip|text|empty|emptyText|confirm|[a-z]+(Label|Text|Title|Message|Hint|Description|Placeholder|Heading|Caption|Summary|Tooltip|Help))$/;
/** Attributes whose string is code. */
const CODE_ATTR =
  /^(className|class|id|key|href|src|type|role|name|value|htmlFor|for|rel|target|method|action|autoComplete|inputMode|enterKeyHint|lang|dir|tabIndex|variant|size|kind|tone|align|as|mode|state|status|icon|to|path|query|param|testId|data-.*|aria-(controls|labelledby|describedby|live|current|haspopup|expanded|selected|hidden|modal|owns|sort|busy|invalid|pressed|checked|disabled|level|orientation|autocomplete|relevant|atomic|keyshortcuts|errormessage|details|activedescendant|multiselectable|readonly|required)|style|width|height|viewBox|d|fill|stroke|xmlns|.*Class(Name)?|.*Id|.*Key|.*Url|.*Href)$/;
/** Calls whose string arguments are code, not text. */
const CODE_CALLS = new Set([
  "querySelector",
  "querySelectorAll",
  "getElementById",
  "getAttribute",
  "setAttribute",
  "removeAttribute",
  "hasAttribute",
  "addEventListener",
  "removeEventListener",
  "dispatchEvent",
  "matchMedia",
  "classNames",
  "cx",
  "get",
  "set",
  "has",
  "delete",
  "append",
  "getItem",
  "setItem",
  "removeItem",
  "startsWith",
  "endsWith",
  "includes",
  "indexOf",
  "split",
  "join",
  "replace",
  "replaceAll",
  "padStart",
  "padEnd",
  "require",
  "import",
  "fetch",
  "request",
  "createElement",
  "useUrlTab",
  "useSearchParam",
  "describe",
  "it",
  "test",
  "toFixed",
  "localeCompare",
  "Symbol",
  "for",
  "log",
  "warn",
  "error",
  "info",
  "debug",
  "trace",
  "RegExp",
  "URL",
  "URLSearchParams",
  "Blob",
  "File",
  "Event",
  "CustomEvent",
  "postMessage",
  "send",
  "subscribe",
  "unsubscribe",
  "hold",
  "release",
  "emit",
  "on",
  "off",
]);

interface Item {
  area: Area;
  file: string;
  line: number;
  kind: "jsxText" | "attr" | "prose" | "thrown";
  text: string;
}

function textOfLiteral(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return (
      node.head.text +
      node.templateSpans.map((span) => `{x}${span.literal.text}`).join("")
    );
  }
  return undefined;
}

function readsAsWords(text: string): boolean {
  const t = text.replaceAll("{x}", " ").trim();
  if (!/\p{L}/u.test(t)) return false;
  if (/:\/\/|^\/|^--|^#|^\.|^@|^\w+\/[\w.-]+$/.test(t)) return false;
  if (/^[A-Z0-9_\s-]+$/.test(t) && !/\s/.test(t)) return false; // GET, POST, ID
  if (/^[a-z][\w-]*$/.test(t)) return false; // identifiers, class names
  if (/^[A-Z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*$/.test(t)) return false; // PascalCase names (displayName, error names), units such as KiB
  if (/^[\w-]+(\s+[\w-]+)*$/.test(t) && t === t.toLowerCase() && !/\s/.test(t))
    return false;
  // class lists: lower-case kebab words only
  if (/^[a-z0-9-]+(\s+[a-z0-9-]+)+$/.test(t) && /-/.test(t)) return false;
  if (/\p{L}{2,}\s+\p{L}{2,}/u.test(t)) return true; // two words
  if (/^\p{Lu}\p{Ll}+/u.test(t)) return true; // one capitalised word
  return false;
}

function calleeName(call: ts.CallExpression | ts.NewExpression): string {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return "";
}

function scanFile(area: Area, file: string, source: string): Item[] {
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const items: Item[] = [];
  const at = (node: ts.Node) =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const push = (node: ts.Node, kind: Item["kind"], text: string) =>
    items.push({
      area,
      file,
      line: at(node),
      kind,
      text: text.replaceAll(/\s+/g, " ").trim(),
    });

  function literalsIn(node: ts.Node, cb: (lit: ts.Node) => void): void {
    if (textOfLiteral(node) !== undefined) cb(node);
    if (ts.isTemplateExpression(node)) {
      for (const span of node.templateSpans) literalsIn(span.expression, cb);
      return;
    }
    ts.forEachChild(node, (child) => literalsIn(child, cb));
  }

  function visit(node: ts.Node): void {
    if (
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isImportTypeNode(node) ||
      ts.isLiteralTypeNode(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isCaseClause(node) ||
      ts.isElementAccessExpression(node)
    ) {
      return;
    }
    if (ts.isJsxText(node)) {
      const t = node.text.replaceAll(/\s+/g, " ").trim();
      if (/\p{L}/u.test(t)) push(node, "jsxText", t);
      return;
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      if (CODE_ATTR.test(name) && !VISIBLE_ATTR.test(name)) return;
      if (VISIBLE_ATTR.test(name) && node.initializer) {
        literalsIn(node.initializer, (lit) => {
          const t = textOfLiteral(lit)!;
          if (/\p{L}/u.test(t)) push(lit, "attr", t);
        });
        return;
      }
    }
    if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken,
        ts.SyntaxKind.InKeyword,
      ].includes(node.operatorToken.kind)
    ) {
      return;
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const name = calleeName(node);
      if (
        ts.isNewExpression(node) &&
        /Error$/.test(name) &&
        node.arguments?.length
      ) {
        literalsIn(node.arguments[0]!, (lit) => {
          const t = textOfLiteral(lit)!;
          if (readsAsWords(t)) push(lit, "thrown", t);
        });
        return;
      }
      if (CODE_CALLS.has(name)) {
        ts.forEachChild(node.expression, visit);
        return;
      }
    }
    if (ts.isPropertyAssignment(node)) {
      // the key is code; the value may be text
      visit(node.initializer);
      return;
    }
    const t = textOfLiteral(node);
    if (t !== undefined) {
      if (readsAsWords(t)) push(node, "prose", t);
      if (ts.isTemplateExpression(node)) {
        for (const span of node.templateSpans) visit(span.expression);
      }
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return items;
}

const words = (t: string) =>
  t
    .replaceAll("{x}", " ")
    .split(/\s+/)
    .filter((w) => /\p{L}/u.test(w)).length;

function count(re: RegExp, text: string): number {
  return [...text.matchAll(re)].length;
}

const all: Item[] = [];
const extra: Record<
  Area,
  {
    files: number;
    intl: Record<string, number>;
    toLocale: number;
    pluralCalls: number;
    oneTernaries: number;
    joins: number;
    labelMaps: number;
    detailReads: number;
    messageReads: number;
    isoDisplay: number;
    agoStrings: number;
    hardLocale: number;
    pseudoPlural: number;
    formatHelpers: number;
    styleLR: number;
    arrows: number;
  }
> = {} as never;

for (const area of AREAS) {
  const e = (extra[area] = {
    files: 0,
    intl: {},
    toLocale: 0,
    pluralCalls: 0,
    oneTernaries: 0,
    joins: 0,
    labelMaps: 0,
    detailReads: 0,
    messageReads: 0,
    isoDisplay: 0,
    agoStrings: 0,
    hardLocale: 0,
    pseudoPlural: 0,
    formatHelpers: 0,
    styleLR: 0,
    arrows: 0,
  });
  for (const rel of new Bun.Glob(`app/${area}/**/*.{ts,tsx}`).scanSync({
    cwd: UI,
  })) {
    if (rel.endsWith(".d.ts")) continue;
    e.files++;
    const source = await Bun.file(join(UI, rel)).text();
    all.push(...scanFile(area, rel, source));
    for (const m of source.matchAll(/\bIntl\.(\w+)/g)) {
      e.intl[m[1]!] = (e.intl[m[1]!] ?? 0) + 1;
    }
    e.toLocale += count(/\.toLocale(String|DateString|TimeString)\(/g, source);
    e.pluralCalls += count(/\bplural\(/g, source);
    e.oneTernaries += count(/(===|!==)\s*1\s*\?/g, source);
    e.joins += count(/\.join\(\s*["'`](, |; | and | · | or )["'`]\s*\)/g, source);
    e.labelMaps += count(
      /\bconst\s+[A-Z][A-Z0-9_]*(LABELS?|TITLES?|NAMES|HINTS|DESCRIPTIONS|TEXT|COPY|MESSAGES)\b/g,
      source,
    );
    e.detailReads += count(/\.detail\b/g, source);
    e.messageReads += count(/\b(error|err|e|problem|issue|cause)\.message\b/g, source);
    e.isoDisplay += count(/\.toISOString\(\)/g, source);
    e.agoStrings += count(/["'`][^"'`\n]*\bago\b[^"'`\n]*["'`]/g, source);
    e.hardLocale += count(/["'`]en(-[A-Z]{2})?["'`]/g, source);
    e.pseudoPlural += count(/\w\(s\)/g, source);
    e.formatHelpers += count(/\bexport function format\w+/g, source);
    e.styleLR += count(
      /\b(marginLeft|marginRight|paddingLeft|paddingRight|borderLeft\w*|borderRight\w*)\s*:|textAlign:\s*["'](left|right)["']|\b(left|right):\s*[-\d`"]/g,
      source,
    );
    e.arrows += count(/[←→‹›«»⟵⟶▸◂▶◀]|Chevron|Arrow(Left|Right)|"(back|forward|next|prev)"/g, source);
  }
}

// ---- report -------------------------------------------------------------

const pad = (s: string | number, n: number) => String(s).padStart(n);
console.log(
  `@bunnery/ui localisation inventory — ${new Date().toISOString().slice(0, 10)}, Bun ${Bun.version}, TypeScript ${ts.version}`,
);
console.log(
  `git ${(await Bun.$`git -C ${REPO} rev-parse --short HEAD`.text()).trim()}\n`,
);
console.log("## 1. User-visible strings in app/** (test files are not in app/)\n");
console.log(
  "area      files  jsxText  attrs  prose  thrown | items  unique  words(unique)",
);
const totals = { files: 0, jsxText: 0, attr: 0, prose: 0, thrown: 0 };
const uniqueAll = new Set<string>();
for (const area of AREAS) {
  const items = all.filter((i) => i.area === area);
  const by = (k: Item["kind"]) => items.filter((i) => i.kind === k).length;
  const unique = new Set(items.map((i) => i.text));
  for (const u of unique) uniqueAll.add(u);
  const w = [...unique].reduce((s, t) => s + words(t), 0);
  totals.files += extra[area].files;
  totals.jsxText += by("jsxText");
  totals.attr += by("attr");
  totals.prose += by("prose");
  totals.thrown += by("thrown");
  console.log(
    `${area.padEnd(8)} ${pad(extra[area].files, 6)} ${pad(by("jsxText"), 8)} ${pad(by("attr"), 6)} ${pad(by("prose"), 6)} ${pad(by("thrown"), 7)} | ${pad(items.length, 5)} ${pad(unique.size, 7)} ${pad(w, 8)}`,
  );
}
const wAll = [...uniqueAll].reduce((s, t) => s + words(t), 0);
console.log(
  `${"total".padEnd(8)} ${pad(totals.files, 6)} ${pad(totals.jsxText, 8)} ${pad(totals.attr, 6)} ${pad(totals.prose, 6)} ${pad(totals.thrown, 7)} | ${pad(all.length, 5)} ${pad(uniqueAll.size, 7)} ${pad(wAll, 8)}`,
);
console.log(
  "\n(items: occurrences; unique: distinct texts per area, and across all areas on the total line; words: in the distinct texts — what a translator would translate once. A template literal counts once, with {x} for each interpolation. jsxText: adjacent text split by an expression counts as separate nodes, so a sentence with a {value} inside is two items.)\n",
);

const interpolated = all.filter(
  (i) => i.text.includes("{x}") && i.kind !== "jsxText",
).length;
console.log(
  `Template literals with interpolations (sentence assembled from parts): ${interpolated}`,
);
const jsxSplit = new Map<string, number>();
for (const i of all.filter((i) => i.kind === "jsxText")) {
  const k = `${i.file}:${i.line}`;
  jsxSplit.set(k, (jsxSplit.get(k) ?? 0) + 1);
}
console.log(
  `JSX text nodes on a line holding two or more (a sentence split around a value): ${[...jsxSplit.values()].filter((n) => n > 1).reduce((s, n) => s + n, 0)}\n`,
);

console.log("## 2. Formats and grammar in app/**\n");
console.log(
  "area      Intl.*                                         toLocale*  plural()  ===1?  join(', ')  label-maps  .toISOString()  'ago'  'en' literal  word(s)  format*()",
);
for (const area of AREAS) {
  const e = extra[area];
  const intl =
    Object.entries(e.intl)
      .sort()
      .map(([k, v]) => `${k}:${v}`)
      .join(" ") || "-";
  console.log(
    `${area.padEnd(8)}  ${intl.padEnd(46)} ${pad(e.toLocale, 9)} ${pad(e.pluralCalls, 9)} ${pad(e.oneTernaries, 6)} ${pad(e.joins, 11)} ${pad(e.labelMaps, 11)} ${pad(e.isoDisplay, 15)} ${pad(e.agoStrings, 6)} ${pad(e.hardLocale, 12)} ${pad(e.pseudoPlural, 8)} ${pad(e.formatHelpers, 10)}`,
  );
}
console.log(
  "\n(Intl.*: every mention, constructors and types alike; ===1?: a ternary on a count of one, the hand-made English plural; label-maps: `const X_LABELS`/`_TITLES`/`_HINTS`/… tables of enum labels; 'ago': string literals containing the word; 'en' literal: a locale fixed to English, e.g. toLocaleString(\"en\"); word(s): the \"service(s)\" pseudo-plural; format*(): exported format helpers, each its own way of writing a number, size, duration or time.)\n",
);

console.log("## 3. Text from the server, read in app/**\n");
console.log("area      .detail  error.message-like");
for (const area of AREAS) {
  console.log(
    `${area.padEnd(8)} ${pad(extra[area].detailReads, 8)} ${pad(extra[area].messageReads, 19)}`,
  );
}

const jobsConstants = await Bun.file(
  join(REPO, "packages/jobs/lib/api/contract/constants.ts"),
).text();
const jobsCodes = jobsConstants
  .slice(jobsConstants.indexOf("export const API_ERROR_STATUS = {"))
  .split("} as const")[0]!
  .match(/^\s+[A-Z_]+:/gm)!.length;
const secConstants = await Bun.file(
  join(REPO, "packages/security/lib/control/contract/constants.ts"),
).text();
const secBlock = secConstants
  .slice(secConstants.indexOf("SECURITY_API_ERROR_CODES"))
  .split("]);")[0]!;
const secCodes = secBlock.match(/"[a-z_]+"/g)!.length;
let secSites = 0;
const secDetails = new Set<string>();
for (const rel of new Bun.Glob("lib/control/**/*.ts").scanSync({
  cwd: join(REPO, "packages/security"),
})) {
  const s = await Bun.file(join(REPO, "packages/security", rel)).text();
  for (const m of s.matchAll(
    /new ApiProblem\(\s*\d+,\s*"[a-z_]+",\s*(["`])((?:\\.|(?!\1).)*)\1/gs,
  )) {
    secSites++;
    secDetails.add(m[2]!);
  }
  secSites += count(/new ApiProblem\(\s*\d+,\s*"[a-z_]+",\s*[^"`\s]/g, s);
}
let jobsDetailSites = 0;
for (const rel of new Bun.Glob("lib/api/**/*.ts").scanSync({
  cwd: join(REPO, "packages/jobs"),
})) {
  const s = await Bun.file(join(REPO, "packages/jobs", rel)).text();
  jobsDetailSites += count(/\bnew ApiError\(|\bdetail:\s*[`"]/g, s);
}
let authCodes = 0;
try {
  const codes = await Bun.file(
    join(REPO, "node_modules/@better-auth/core/dist/error/codes.mjs"),
  ).text();
  authCodes = count(/^\s+[A-Z_]+:\s*/gm, codes);
} catch {}
console.log(`
@bunnery/jobs API: ${jobsCodes} problem codes (API_ERROR_STATUS); ${jobsDetailSites} places in lib/api that build a detail or an ApiError; a 5xx detail is the generic title, a 4xx detail is often the library error's own English message.
@bunnery/security control API: ${secCodes} problem codes (SECURITY_API_ERROR_CODES); ${secSites} \`new ApiProblem(\` sites with ${secDetails.size} distinct literal details (the rest are built from a variable).
better-auth (the sign-in UI's server): ${authCodes} base error codes in @better-auth/core (plugins add their own), each with an English message.`);

console.log("\n## 4. Right-to-left: physical against logical CSS\n");
const PHYSICAL: Record<string, RegExp> = {
  "margin-left/right": /\bmargin-(left|right)\s*:/g,
  "padding-left/right": /\bpadding-(left|right)\s*:/g,
  "border-left/right*": /\bborder-(left|right)(-\w+)?\s*:/g,
  "border-*-left/right-radius": /\bborder-(top|bottom)-(left|right)-radius\s*:/g,
  "left: / right:": /(?:^|[\s;{])(left|right)\s*:/g,
  "text-align: left/right": /\btext-align\s*:\s*(left|right)\b/g,
  "float/clear: left/right": /\b(float|clear)\s*:\s*(left|right)\b/g,
  "translateX(…)": /translateX\(/g,
  "background-position left/right": /background-position\s*:[^;]*(left|right)/g,
  "4-value margin/padding": /\b(margin|padding)\s*:\s*[^;{}\s]+\s+[^;{}\s]+\s+[^;{}\s]+\s+[^;{}\s]+\s*[;}]/g,
};
const LOGICAL: Record<string, RegExp> = {
  "*-inline*": /\b(margin|padding|border|inset|scroll-margin|scroll-padding)-inline(-start|-end)?(-\w+)?\s*:/g,
  "*-block*": /\b(margin|padding|border|inset|scroll-margin|scroll-padding)-block(-start|-end)?(-\w+)?\s*:/g,
  "inset-inline-start/end": /\binset-inline-(start|end)\s*:/g,
  "text-align: start/end": /\btext-align\s*:\s*(start|end)\b/g,
  "border-start-*-radius": /\bborder-(start|end)-(start|end)-radius\s*:/g,
};
const cssFiles = [
  ...new Bun.Glob("app/**/*.css").scanSync({ cwd: UI }),
].sort();
const phys: Record<string, number> = {};
const logi: Record<string, number> = {};
const perFile: { file: string; physical: number; logical: number }[] = [];
let cssLines = 0;
for (const rel of cssFiles) {
  const css = (await Bun.file(join(UI, rel)).text()).replaceAll(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  cssLines += css.split("\n").length;
  let p = 0;
  let l = 0;
  for (const [k, re] of Object.entries(PHYSICAL)) {
    const n = count(re, css);
    phys[k] = (phys[k] ?? 0) + n;
    p += n;
  }
  for (const [k, re] of Object.entries(LOGICAL)) {
    if (k === "inset-inline-start/end") continue; // inside *-inline*
    const n = count(re, css);
    logi[k] = (logi[k] ?? 0) + n;
    l += n;
  }
  perFile.push({ file: rel, physical: p, logical: l });
}
console.log(`${cssFiles.length} stylesheets, ${cssLines} lines (comments stripped)\n`);
console.log("physical (mirrors wrongly in RTL):");
for (const [k, n] of Object.entries(phys)) console.log(`  ${k.padEnd(32)} ${pad(n, 4)}`);
console.log(
  `  ${"total".padEnd(32)} ${pad(Object.values(phys).reduce((a, b) => a + b, 0), 4)}`,
);
console.log("logical (already direction-aware):");
for (const [k, n] of Object.entries(logi)) console.log(`  ${k.padEnd(32)} ${pad(n, 4)}`);
console.log(
  `  ${"total".padEnd(32)} ${pad(Object.values(logi).reduce((a, b) => a + b, 0), 4)}`,
);
console.log("\nper stylesheet (physical / logical):");
for (const f of perFile) console.log(`  ${f.file.padEnd(52)} ${pad(f.physical, 4)} / ${pad(f.logical, 4)}`);
console.log("\nInline styles and icons in app/**/*.{ts,tsx}:");
console.log("area      style left/right  arrow/chevron glyphs or names");
for (const area of AREAS) {
  console.log(`${area.padEnd(8)} ${pad(extra[area].styleLR, 17)} ${pad(extra[area].arrows, 29)}`);
}
console.log(
  `\nshell: lib/kit/shell.ts writes <html lang="en"> with no dir (${count(/lang="en"/g, await Bun.file(join(UI, "lib/kit/shell.ts")).text())} occurrence).`,
);

console.log("\n## 5. Samples (first three per kind and area, to judge the heuristic)\n");
for (const area of AREAS) {
  for (const kind of ["jsxText", "attr", "prose", "thrown"] as const) {
    const s = all.filter((i) => i.area === area && i.kind === kind).slice(0, 3);
    for (const i of s) {
      console.log(
        `${area}/${kind}  ${relative("app", i.file)}:${i.line}  ${JSON.stringify(i.text.slice(0, 90))}`,
      );
    }
  }
}

if (process.argv.includes("--dump")) {
  await Bun.write(
    join(import.meta.dir, "inventory.strings.json"),
    JSON.stringify(all, null, 1),
  );
}
