/**
 * Runs every probe of the localisation plan (`../../../i18n.md`) and prints
 * the results: sizes (Bun.build, minified, browser), typing (tsc), the own
 * layer's output in three locales, its differential against
 * intl-messageformat, and the lazy-locale split. Bytes and behaviour only:
 * no speed is measured.
 *
 * Copy this folder outside the repository, install, run:
 *   cp -r docs/plans/bun-ui/evidence/i18n/probes <scratch>/probe
 *   cd <scratch>/probe && bun install && bun measure.ts
 */
import { compileMessage } from "@lingui/message-utils/compileMessage";
import { gzipSync } from "node:zlib";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadavg, cpus, tmpdir } from "node:os";

const here = import.meta.dir;
const pkg = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
console.log(`localisation probes — ${new Date().toISOString().slice(0, 10)}, Bun ${Bun.version} (${Bun.revision.slice(0, 9)}), ${process.platform} ${process.arch}`);
console.log(`load average at start ${loadavg().map((n) => n.toFixed(1)).join(" ")} on ${cpus().length} cores (the machine is shared: wall times below are one run each, not a benchmark)`);
console.log(`versions: ${Object.entries(pkg.dependencies).map(([k, v]) => `${k}@${v}`).join(", ")}\n`);

// Lingui's catalogue, compiled ahead of time as `lingui compile` does
const linguiSource = {
  greeting: "Hello {name}",
  jobs: "{count, plural, =0 {No jobs} one {# job} other {# jobs}} in {queue}",
  state: "{state, select, failed {Retrying} dead {Dead} other {Waiting}}",
  ran: "Ran on {when, date, medium}",
  plain: "Skip to content",
};
writeFileSync(join(here, "libs/lingui-compiled.json"), JSON.stringify(Object.fromEntries(Object.entries(linguiSource).map(([k, v]) => [k, compileMessage(v)]))));

// ---- 1. sizes --------------------------------------------------------------
const out = mkdtempSync(join(tmpdir(), "i18n-probe-"));
async function size(entry: string, external: string[]) {
  const r = await Bun.build({ entrypoints: [join(here, entry)], minify: true, target: "browser", external, outdir: join(out, entry.replaceAll("/", "_")) });
  if (!r.success) throw new AggregateError(r.logs, entry);
  const js = r.outputs.filter((o) => o.kind === "entry-point")[0]!;
  const bytes = new Uint8Array(await js.arrayBuffer());
  return { bytes: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length };
}
const kb = (n: number) => `${(n / 1024).toFixed(1)} KiB`;
const ROWS: [string, string, boolean][] = [
  ["own layer (core)", "libs/own-entry.ts", false],
  ["own layer + React binding", "libs/own-react.tsx", true],
  ["intl-messageformat", "libs/intl-messageformat.ts", false],
  ["react-intl", "libs/react-intl.tsx", true],
  ["i18next", "libs/i18next.ts", false],
  ["i18next + react-i18next", "libs/react-i18next.tsx", true],
  ["@lingui/core (compiled catalogue)", "libs/lingui-core.ts", false],
  ["@lingui/core + @lingui/react", "libs/lingui-react.tsx", true],
  ["messageformat 4 (MF2)", "libs/messageformat-mf2.ts", false],
  ["typesafe-i18n (i18nString)", "libs/typesafe-i18n.ts", false],
];
console.log("## 1. Bundle bytes, minified, target browser (React external: the library's own cost)\n");
console.log("probe                                    bytes        gzip");
for (const [name, entry] of ROWS) {
  const s = await size(entry, ["react", "react-dom", "react/jsx-runtime", "react-dom/client"]);
  console.log(`${name.padEnd(38)} ${kb(s.bytes).padStart(10)} ${kb(s.gzip).padStart(10)}   (${s.bytes} / ${s.gzip} B)`);
}

// ---- 2. lazy locales ---------------------------------------------------------
console.log("\n## 2. Locales on demand: own/lazy.ts, splitting on\n");
{
  const r = await Bun.build({ entrypoints: [join(here, "own/lazy.ts")], minify: true, target: "browser", splitting: true, outdir: join(out, "lazy") });
  if (!r.success) throw new AggregateError(r.logs);
  for (const o of r.outputs) {
    const text = await o.text();
    const has = (s: string) => (text.includes(s) ? "yes" : "no");
    console.log(`${o.kind.padEnd(12)} ${o.path.split("/").pop()!.padEnd(28)} ${String(text.length).padStart(6)} B  en "Hello {name}": ${has("Hello {name}")}  fr "Bonjour": ${has("Bonjour")}  ar "مرحبا": ${has("مرحبا")}`);
  }
}

// ---- 3. typing ---------------------------------------------------------------
console.log("\n## 3. Typing (tsc --noEmit; a @ts-expect-error line that is not an error fails the check)\n");
const tsc = join(here, "node_modules/typescript/bin/tsc");
async function check(project: string): Promise<{ code: number; out: string }> {
  const p = Bun.spawnSync(["bun", tsc, "--noEmit", "-p", project], { cwd: here });
  return { code: p.exitCode, out: (p.stdout.toString() + p.stderr.toString()).trim() };
}
for (const [name, project] of [["own layer (own/types.check.ts)", "tsconfig.json"], ["i18next CustomTypeOptions", "types-i18next/tsconfig.json"], ["react-intl FormatjsIntl.Message", "types-react-intl/tsconfig.json"], ["@lingui/core, no macro", "types-lingui/tsconfig.json"]] as const) {
  const r = await check(project);
  console.log(`${name}: exit ${r.code}${r.out ? `\n  ${r.out.split("\n").join("\n  ")}` : ""}`);
}
// negative control: drop one @ts-expect-error from the own layer's check; it must now fail
{
  const file = join(here, "own/types.check.ts");
  const original = readFileSync(file, "utf8");
  writeFileSync(file, original.replace("// @ts-expect-error a misspelled argument\n", ""));
  try {
    const r = await check("tsconfig.json");
    console.log(`negative control (own layer, the misspelled-argument line unmarked): exit ${r.code} ${r.code !== 0 ? "— caught" : "— MISSED"}\n  ${r.out.split("\n").slice(0, 3).join("\n  ")}`);
  } finally {
    writeFileSync(file, original);
  }
}
// what the unchecked libraries let through
{
  const ri = await check("types-react-intl/tsconfig.json");
  const li = await check("types-lingui/tsconfig.json");
  console.log(`react-intl: a missing and a misspelled value compile: ${ri.code === 0 ? "yes" : "no"}; @lingui/core without its macro: an unknown id and wrong values compile: ${li.code === 0 ? "yes" : "no"}`);
}

// ---- 4. a catalogue the size of the UIs' text: type-check cost ---------------
console.log("\n## 4. Type-check cost of a catalogue the UIs' size (3,341 messages, one call each; wall time of one run, informational)\n");
{
  const dir = mkdtempSync(join(here, "synthetic-"));
  try {
    const shapes = [
      "Plain words for key {i}",
      "Hello {name}, key {i}",
      "{count, plural, =0 {No items} one {# item} other {# items}} in {queue} ({i})",
      "{state, select, failed {Retrying} dead {Dead} other {Waiting}} for {i}",
      "Ran on {when, date, medium}, at {when, time, short}; key {i}",
    ];
    const lines: string[] = [];
    const calls: string[] = [];
    for (let i = 0; i < 3341; i++) {
      const shape = shapes[i % shapes.length]!.replace("{i}", String(i));
      lines.push(`  k${i}: ${JSON.stringify(shape)},`);
      const args = [
        "",
        `, { name: "Ada" }`,
        `, { count: 2, queue: "mail" }`,
        `, { state: "failed" }`,
        `, { when: 0 }`,
      ][i % shapes.length];
      calls.push(`t.t("k${i}"${args});`);
    }
    writeFileSync(join(dir, "cat.ts"), `export const cat = {\n${lines.join("\n")}\n} as const;\n`);
    writeFileSync(join(dir, "use.ts"), `import { createTranslator } from "../own/i18n";\nimport { cat } from "./cat";\nconst t = createTranslator("en", cat);\n${calls.join("\n")}\n`);
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ extends: "../tsconfig.json", include: ["use.ts"] }));
    const base = mkdtempSync(join(here, "synthetic-base-"));
    writeFileSync(join(base, "use.ts"), `import { cat } from "../${dir.split("/").pop()}/cat";\nconst t = { t: (k: keyof typeof cat, a?: object) => String(k) + String(a) };\n${calls.join("\n")}\n`);
    writeFileSync(join(base, "tsconfig.json"), JSON.stringify({ extends: "../tsconfig.json", include: ["use.ts"] }));
    // the generator's alternative: argument types written out per key by a script
    const gen = mkdtempSync(join(here, "synthetic-gen-"));
    const argTypes = ["[]", "[args: { name: string | number }]", "[args: { count: number; queue: string | number }]", "[args: { state: \"failed\" | \"dead\" | (string & {}) }]", "[args: { when: Date | number }]"];
    writeFileSync(join(gen, "args.ts"), `export interface CatArgs {\n${Array.from({ length: 3341 }, (_, i) => `  k${i}: ${argTypes[i % 5]};`).join("\n")}\n}\n`);
    writeFileSync(join(gen, "use.ts"), `import type { CatArgs } from "./args";\nconst t = { t: <K extends keyof CatArgs>(k: K, ...a: CatArgs[K]) => String(k) + String(a) };\n${calls.join("\n")}\n`);
    writeFileSync(join(gen, "tsconfig.json"), JSON.stringify({ extends: "../tsconfig.json", include: ["use.ts"] }));
    const runs: [string, string][] = [["keys only (no argument types)", base], ["generated argument types", gen], ["own layer, types parsed from the strings", dir]];
    for (const [name, project] of runs) {
      const start = performance.now();
      const r = await check(join(project, "tsconfig.json"));
      const tscS = (performance.now() - start) / 1000;
      const start7 = performance.now();
      const env = { ...process.env };
      delete env.AGENT; delete env.CLAUDECODE; delete env.REPL_ID;
      const b = Bun.spawnSync(["bun", "--check"], { cwd: project, env });
      const bunS = (performance.now() - start7) / 1000;
      console.log(`${name.padEnd(42)} tsc 6: exit ${r.code} ${tscS.toFixed(1)} s   bun --check (TypeScript ${Bun.spawnSync(["bun", "-p", "process.versions.typescript"]).stdout.toString().trim()}): exit ${b.exitCode} ${bunS.toFixed(1)} s${r.code ? `\n  ${r.out.split("\n").slice(0, 3).join("\n  ")}` : ""}`);
    }
    rmSync(base, { recursive: true, force: true });
    rmSync(gen, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 5. behaviour --------------------------------------------------------------
console.log("\n## 5. The own layer in en, fr and ar (own/run.ts)\n");
{
  const r = Bun.spawnSync(["bun", "own/run.ts"], { cwd: here });
  console.log((r.stdout.toString() + r.stderr.toString()).trim() || `(no output, exit ${r.exitCode})`);
}

console.log("\n## 6. Differential: the own layer against intl-messageformat, same strings and arguments\n");
{
  const { IntlMessageFormat } = await import("intl-messageformat");
  const { createTranslator } = await import("./own/i18n");
  const { en } = await import("./own/en");
  const { fr } = await import("./own/fr");
  const { ar } = await import("./own/ar");
  let same = 0;
  const diffs: string[] = [];
  const when = Date.UTC(2026, 11, 24, 12);
  for (const [locale, m] of [["en", en], ["fr", fr], ["ar", ar]] as const) {
    const own = createTranslator(locale, en, m);
    const cases: [keyof typeof en, Record<string, unknown>][] = [
      ["greeting", { name: "Ada" }],
      ...[0, 1, 2, 3, 11, 100, 12345].map((count) => ["jobs", { count, queue: "mail" }] as [keyof typeof en, Record<string, unknown>]),
      ...["failed", "dead", "waiting"].map((state) => ["state", { state }] as [keyof typeof en, Record<string, unknown>]),
      ["ran", { when }],
      ...[1, 2, 3, 4, 11, 21].map((n) => ["place", { n }] as [keyof typeof en, Record<string, unknown>]),
      ["plain", {}],
    ];
    for (const [key, args] of cases) {
      const a = (own.t as (k: string, a: object) => string)(key, args);
      const b = String(new IntlMessageFormat(m[key], locale).format(args as never));
      if (a === b) same++;
      else diffs.push(`${locale} ${key} ${JSON.stringify(args)}: own ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    }
  }
  console.log(`${same} identical, ${diffs.length} different${diffs.length ? `\n  ${diffs.join("\n  ")}` : ""}`);
}

rmSync(out, { recursive: true, force: true });
