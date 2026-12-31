/**
 * The strict-types ratchet (`scripts/strict-types.ts`): the shipped code
 * against `scripts/strict-types/known.json`, `exceptions.json` and the two
 * generated `bunfig.toml` blocks. One count of the whole tree, then each of
 * the six checks, each with its negative control.
 */
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Counts, Finding, Scan } from "../strict-types";
import {
  compareBlocks,
  compareCounts,
  compareExceptions,
  compareExisting,
  compareGrowth,
  countFindings,
  EXCEPTIONS_PATH,
  formatKnown,
  KINDS,
  knownAt,
  knownBlock,
  KNOWN_PATH,
  DECLARATIONS_PATH,
  lintScan,
  loadDeclarations,
  loadExceptions,
  loadKnown,
  looseTypes,
  lowered,
  MARKERS,
  readBlock,
  readExceptions,
  readKnown,
  ROOT,
  RULES,
  rulesBlock,
  scanShipped,
  shippedPaths,
  unknownSelector,
  withBlocks,
} from "../strict-types";

const FIXTURES = "scripts/__tests__/fixtures/strict-types";
const bunfig = readFileSync(join(ROOT, "bunfig.toml"), "utf8");
const known = loadKnown();
const exceptions = loadExceptions();
const base = knownAt("origin/develop");

let tree: Scan = { findings: [], suppressed: [] };
const scratch = mkdtempSync(join(tmpdir(), "strict-types-"));

beforeAll(async () => {
  // A quarter of the cores for each of the two runs: the suite runs in
  // parallel, and its timing tests share the machine with this count.
  tree = await scanShipped(
    ROOT,
    Math.max(2, Math.floor(availableParallelism() / 4)),
  );
}, 180_000);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** The kinds a fixture line says it reports: `// expect: a, b` at its end. */
function expected(line: string): string[] {
  const marker = /\/\/ expect: ([a-z-]+(?:, [a-z-]+)*)$/.exec(line);
  return marker?.[1] === undefined ? [] : marker[1].split(", ");
}

/** Findings grouped by line, each line's kinds sorted. */
function byLine(findings: readonly Finding[]): Map<number, string[]> {
  const lines = new Map<number, string[]>();
  for (const finding of findings)
    lines.set(finding.line, [...(lines.get(finding.line) ?? []), finding.kind]);
  for (const kinds of lines.values()) kinds.sort();
  return lines;
}

/** A finding at a made-up place, for the pure checks. */
function finding(
  file: string,
  kind: Finding["kind"],
  justification?: string,
): Finding {
  return {
    file,
    line: 1,
    column: 1,
    kind,
    message: "fixture",
    ...(justification === undefined ? {} : { justification }),
  };
}

describe("the rules", () => {
  for (const [name, jobs] of [
    ["shipped", false],
    ["jobs", true],
  ] as const) {
    test(`${name}.ts reports exactly what each line expects`, async () => {
      const path = `${FIXTURES}/${name}.ts`;
      const scan = await lintScan({
        cwd: ROOT,
        base: ROOT,
        paths: [path],
        jobs,
        noIgnore: true,
      });
      const lines = readFileSync(join(ROOT, path), "utf8").split("\n");
      const found = byLine(scan.findings);
      const differences = lines.flatMap((line, index) => {
        const want = expected(line).sort().join(", ");
        const have = (found.get(index + 1) ?? []).join(", ");
        return want === have
          ? []
          : [`${path}:${index + 1} expects [${want}], reports [${have}]`];
      });
      expect(differences).toEqual([]);
      // The fixture covers every kind, so a rule that stopped reporting fails here.
      expect(new Set(scan.findings.map((f) => f.kind))).toEqual(
        new Set(name === "shipped" ? KINDS : ["unknown"]),
      );
    });

    test(`the declaration scan agrees with the lint on ${name}.ts`, async () => {
      const path = `${FIXTURES}/${name}.ts`;
      const scan = await lintScan({
        cwd: ROOT,
        base: ROOT,
        paths: [path],
        jobs,
        noIgnore: true,
      });
      const text = readFileSync(join(ROOT, path), "utf8");
      const lint = [...scan.findings, ...scan.suppressed]
        .filter((f) => f.kind === "any" || f.kind === "unknown")
        .map((f) => `${f.line} ${f.kind}`)
        .sort();
      const loose = looseTypes(text, path, jobs)
        .map((f) => `${f.line} ${f.kind}`)
        .sort();
      expect(loose).toEqual(lint);
      expect(loose.length).toBeGreaterThan(2);
    });
  }

  test("the job-default clause applies to @bunnery/jobs and @bunnery/nest alone", () => {
    expect(unknownSelector(true)).toContain("TData|TResult|TArgs");
    expect(unknownSelector(false)).not.toContain("TData|TResult");
    expect(shippedPaths(ROOT).jobs).toEqual([
      "packages/jobs/lib",
      "packages/nest/lib",
    ]);
    expect(shippedPaths(ROOT).rest).toContain("packages/ui/app");
  });

  test("looseTypes reads declarations as emitted", () => {
    const dts = [
      "export declare function isFoo(value: unknown): value is Foo;",
      "export declare function readFoo(value: unknown): Foo;",
      "export declare class Readers { readonly parseFoo: (raw: unknown) => Foo; }",
      "export declare const factors: () => Record<string, any>;",
      "export interface Queue<TData = unknown> { data?: TData }",
      "export interface Bag { value: unknown }",
    ].join("\n");
    expect(looseTypes(dts, "x.d.ts", false)).toEqual([
      { line: 4, kind: "any" },
      { line: 5, kind: "unknown" },
      { line: 6, kind: "unknown" },
    ]);
    expect(looseTypes(dts, "x.d.ts", true).map((f) => f.line)).toEqual([4, 6]);
  });
});

describe("the effective config", () => {
  /** Reads a rule's severity from `bun lint --print-config`'s parsed output. */
  const readSeverity = (value: unknown, rule: string): number | undefined => {
    if (typeof value !== "object" || value === null || !("rules" in value))
      return undefined;
    const rules = value.rules;
    if (typeof rules !== "object" || rules === null) return undefined;
    const entry = Object.entries(rules).find(([name]) => name === rule)?.[1];
    if (Array.isArray(entry) && typeof entry[0] === "number") return entry[0];
    return typeof entry === "number" ? entry : undefined;
  };
  const severity = (config: string, rule: string): number | undefined =>
    readSeverity(JSON.parse(config), rule);
  const printConfig = (path: string): string =>
    Bun.spawnSync({
      cmd: ["bun", "lint", "--no-script", `--print-config=${path}`],
      cwd: ROOT,
      stdout: "pipe",
      stderr: "pipe",
    }).stdout.toString();

  test("an unlisted shipped file gets every rule as an error, a test file none of the new ones", () => {
    const unlisted = printConfig(
      "packages/contract/lib/__strict_types_unlisted__.ts",
    );
    const app = printConfig("packages/ui/app/__strict_types_unlisted__.tsx");
    const testFile = printConfig(
      "packages/contract/__tests__/__strict_types__.test.ts",
    );
    for (const kind of KINDS) {
      expect(severity(unlisted, RULES[kind]), `${kind} in lib/`).toBe(2);
      expect(severity(app, RULES[kind]), `${kind} in ui's app/`).toBe(2);
    }
    for (const kind of ["any", "assertion", "unknown"] as const)
      expect(severity(testFile, RULES[kind]) ?? 0, `${kind} in a test`).toBe(0);
  });

  // Like the unsafe-* case below: once no listed file has casts and no
  // `any`, there is none to read, so this skips, visibly.
  const castsNoAny = [...known.keys()].find((path) => {
    const counts = known.get(path) ?? {};
    return (counts.assertion ?? 0) > 0 && (counts.any ?? 0) === 0;
  });
  test.skipIf(castsNoAny === undefined)(
    "a listed file has its listed kinds off (no-unsafe-* back to warnings) and the rest on",
    () => {
      const config = printConfig(castsNoAny ?? "");
      expect(severity(config, RULES.assertion)).toBe(0);
      expect(severity(config, RULES.any)).toBe(2);
    },
  );

  // Once the lists hold no `unsafe-*` finding there is no listed file to
  // read, so this skips, visibly, rather than reading a config for "".
  const unsafe = [...known.keys()].find(
    (path) => (known.get(path)?.["unsafe-assignment"] ?? 0) > 0,
  );
  test.skipIf(unsafe === undefined)(
    "a listed file with unsafe-assignment findings has the rule back to a warning",
    () => {
      expect(
        severity(printConfig(unsafe ?? ""), RULES["unsafe-assignment"]),
      ).toBe(1);
    },
  );
});

describe("check 1: the bunfig blocks are generated from known.json", () => {
  test("both blocks match", () => {
    expect(compareBlocks(bunfig, known)).toEqual([]);
  });

  test("control: a block with another list of files, or edited rules, fails", () => {
    // One file more than the list holds, so it works on an empty list too.
    const other = new Map(known);
    other.set("packages/contract/lib/__strict_types_other__.ts", { any: 1 });
    const edited = bunfig.replace(
      readBlock(bunfig, MARKERS.known) ?? "",
      knownBlock(other),
    );
    expect(compareBlocks(edited, known).map((p) => p.case)).toEqual(["block"]);
    const rules = bunfig.replace(
      rulesBlock(),
      rulesBlock().replace('"error"', '"warn"'),
    );
    expect(compareBlocks(rules, known).map((p) => p.case)).toEqual(["block"]);
    expect(
      compareBlocks(bunfig.replace(MARKERS.known.end, ""), known).map(
        (p) => p.case,
      ),
    ).toEqual(["block"]);
  });

  test("withBlocks is stable: writing the blocks again changes nothing", () => {
    expect(withBlocks(bunfig, known)).toBe(bunfig);
    const bare = bunfig
      .replace(`${readBlock(bunfig, MARKERS.rules) ?? ""}\n\n`, "")
      .replace(`${readBlock(bunfig, MARKERS.known) ?? ""}\n\n`, "");
    expect(withBlocks(bare, known)).toBe(bunfig);
  });
});

test("the generated blocks are what bun fmt writes, for any known list", () => {
  const varied: Counts = new Map([
    ["packages/a/lib/x.ts", { any: 1, "unsafe-call": 2 }],
    ["packages/a/lib/y.ts", { any: 1 }],
    [
      "packages/security/lib/control/a/very/long/path/to/one/listed/file.ts",
      { unknown: 1 },
    ],
  ]);
  const dir = join(scratch, "fmt");
  mkdirSync(dir, { recursive: true });
  for (const [name, list] of [
    ["varied", varied],
    ["tree", known],
  ] as const) {
    const file = join(dir, "bunfig.toml");
    writeFileSync(file, withBlocks(bunfig, list));
    const check = Bun.spawnSync({
      cmd: ["bun", "fmt", "--check", "bunfig.toml"],
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(
      check.exitCode,
      `${name}: ${check.stdout.toString()}${check.stderr.toString()}`,
    ).toBe(0);
  }
});

describe("check 2: each listed file has exactly its counts", () => {
  test("every listed file", () => {
    const problems = compareCounts(tree, known).filter(
      (p) => p.case === "count",
    );
    expect(problems.map((p) => p.message)).toEqual([]);
  });

  // Needs a listed file with casts; once none is listed, this skips, visibly.
  const listedCasts = [...known.keys()].find(
    (path) => (known.get(path)?.assertion ?? 0) > 0,
  );
  test.skipIf(listedCasts === undefined)(
    "control: one finding fewer says lower it; one more names the new one",
    async () => {
      const file = listedCasts ?? "";
      const first = tree.findings.findIndex(
        (f) => f.file === file && f.kind === "assertion",
      );
      const fewer = {
        ...tree,
        findings: tree.findings.filter((_f, index) => index !== first),
      };
      const lower = compareCounts(fewer, known);
      expect(lower.map((p) => p.case)).toEqual(["count"]);
      expect(lower[0]?.message).toContain("lower it to");
      expect(lower[0]?.message).toContain(file);

      // A real copy of the listed file with one more cast planted.
      const dir = join(scratch, "listed");
      mkdirSync(dir, { recursive: true });
      const copy = join(dir, "copy.ts");
      writeFileSync(
        copy,
        `${readFileSync(join(ROOT, file), "utf8")}\nexport const planted = 1 as number;\n`,
      );
      const planted = await lintScan({
        cwd: ROOT,
        base: dir,
        paths: [copy],
        jobs: false,
        noIgnore: true,
      });
      const original = tree.findings.filter(
        (f) => f.file === file && f.kind === "assertion",
      ).length;
      const casts = planted.findings.filter((f) => f.kind === "assertion");
      expect(casts.length).toBe(original + 1);
      const more = compareCounts(
        {
          ...tree,
          findings: [
            ...tree.findings.filter(
              (f) => !(f.file === file && f.kind === "assertion"),
            ),
            ...casts.map((f) => ({ ...f, file })),
          ],
        },
        known,
      );
      expect(more.map((p) => p.case)).toEqual(["count"]);
      expect(more[0]?.message).toContain("more than the");
    },
  );
});

describe("check 3: an unlisted shipped file has no finding", () => {
  test("every unlisted file", () => {
    const problems = compareCounts(tree, known).filter(
      (p) => p.case === "unlisted",
    );
    expect(problems.map((p) => p.message)).toEqual([]);
  });

  test("control: a clean file with a planted cast, any and unknown field fails", async () => {
    const dirty = new Set(tree.findings.map((f) => f.file));
    const clean = "packages/contract/lib/index.ts";
    expect(
      dirty.has(clean) || known.has(clean),
      `${clean} must be clean for this control`,
    ).toBe(false);
    const dir = join(scratch, "unlisted");
    mkdirSync(dir, { recursive: true });
    const copy = join(dir, "planted.ts");
    copyFileSync(join(ROOT, clean), copy);
    writeFileSync(
      copy,
      `${readFileSync(copy, "utf8")}\nexport const plantedCast = 1 as number;\nexport const plantedAny: any = 1;\nexport interface PlantedField {\n  value: unknown;\n}\n`,
    );
    const planted = await lintScan({
      cwd: ROOT,
      base: dir,
      paths: [copy],
      jobs: false,
      noIgnore: true,
    });
    const kinds = planted.findings
      .filter(
        (f) =>
          f.kind === "any" || f.kind === "assertion" || f.kind === "unknown",
      )
      .map((f) => f.kind)
      .sort();
    expect(kinds).toEqual(["any", "assertion", "unknown"]);
    const problems = compareCounts(
      {
        ...tree,
        findings: [
          ...tree.findings,
          ...planted.findings.map((f) => ({ ...f, file: clean })),
        ],
      },
      known,
    );
    expect(problems.map((p) => p.case)).toEqual(["unlisted"]);
    expect(problems[0]?.message).toContain(clean);
  });
});

describe("check 4: known.json never grows against origin/develop", () => {
  test.skipIf(base === undefined)("no new file and no higher count", () => {
    expect(
      compareGrowth(known, base ?? new Map()).map((p) => p.message),
    ).toEqual([]);
  });
  if (base === undefined)
    test("(skipped above: origin/develop has no known.json, or the ref is missing)", () => {
      expect(knownAt("origin/develop")).toBeUndefined();
    });

  test("control: an added line or a raised count fails", () => {
    const grown: Counts = new Map(known);
    grown.set("packages/contract/lib/__added__.ts", { any: 1 });
    const first = [...known.keys()][0] ?? "";
    const counts = known.get(first) ?? {};
    const kind = KINDS.find((k) => (counts[k] ?? 0) > 0) ?? "assertion";
    grown.set(first, { ...counts, [kind]: (counts[kind] ?? 0) + 1 });
    expect(compareGrowth(grown, known).map((p) => p.case)).toEqual([
      "grew",
      "grew",
    ]);
    expect(compareGrowth(known, known)).toEqual([]);
  });
});

describe("check 5: every directive is a reviewed exception", () => {
  test("the shipped code's directives are exactly exceptions.json", () => {
    expect(
      compareExceptions(tree.suppressed, exceptions).map((p) => p.message),
    ).toEqual([]);
  });

  test("control: a directive without an exception, without a reason, or miscounted fails", async () => {
    const path = `${FIXTURES}/shipped.ts`;
    const fixture = await lintScan({
      cwd: ROOT,
      base: ROOT,
      paths: [path],
      jobs: false,
      noIgnore: true,
    });
    expect(fixture.suppressed).toHaveLength(1);
    const reason = fixture.suppressed[0]?.justification ?? "";
    expect(reason).toBe("the fixture's reviewed reason");
    expect(
      compareExceptions(fixture.suppressed, []).map((p) => p.case),
    ).toEqual(["directive"]);
    const entry = { file: path, rule: RULES.any, count: 1, reason };
    expect(compareExceptions(fixture.suppressed, [entry])).toEqual([]);
    expect(
      compareExceptions(fixture.suppressed, [{ ...entry, count: 2 }]).map(
        (p) => p.case,
      ),
    ).toEqual(["directive"]);
    expect(compareExceptions([], [entry]).map((p) => p.case)).toEqual([
      "directive",
    ]);
    const bare = compareExceptions(
      [finding("packages/x/lib/a.ts", "any", "")],
      [],
    );
    expect(bare[0]?.message).toContain("no reason");
  });
});

describe("check 6: every listed file exists", () => {
  test("every file", () => {
    expect(compareExisting(known)).toEqual([]);
  });

  test("control: a listed file that is gone fails", () => {
    const gone: Counts = new Map([
      ["packages/contract/lib/__gone__.ts", { any: 1 }],
    ]);
    expect(compareExisting(gone).map((p) => p.case)).toEqual(["missing"]);
  });
});

describe("the lists' files", () => {
  test("known.json is in --write's own format, and readable", () => {
    const text = readFileSync(join(ROOT, KNOWN_PATH), "utf8");
    expect(formatKnown(readKnown(JSON.parse(text)))).toBe(text);
    expect(known.size).toBe(Object.keys(JSON.parse(text)).length);
  });

  test("declarations.json is in the same format, lists existing files, and never grows", () => {
    const text = readFileSync(join(ROOT, DECLARATIONS_PATH), "utf8");
    const budget = loadDeclarations();
    expect(formatKnown(budget)).toBe(text);
    expect(compareExisting(budget)).toEqual([]);
    for (const counts of budget.values())
      expect(
        Object.keys(counts).every(
          (kind) => kind === "any" || kind === "unknown",
        ),
      ).toBe(true);
    const shown = Bun.spawnSync({
      cmd: ["git", "show", `origin/develop:${DECLARATIONS_PATH}`],
      cwd: ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (shown.exitCode === 0)
      expect(
        compareGrowth(budget, readKnown(JSON.parse(shown.stdout.toString()))),
      ).toEqual([]);
    else
      console.log(
        `${DECLARATIONS_PATH}: origin/develop has none yet, so its growth is not checked`,
      );
  });

  test("exceptions.json is readable and every entry has a reason", () => {
    const parsed = readExceptions(
      JSON.parse(readFileSync(join(ROOT, EXCEPTIONS_PATH), "utf8")),
    );
    expect(parsed.every((e) => e.reason.trim() !== "")).toBe(true);
    expect(() =>
      readExceptions([{ file: "a", rule: RULES.any, count: 1, reason: " " }]),
    ).toThrow("no reason");
    expect(() => readKnown({ a: { nonsense: 1 } })).toThrow("unknown kind");
    expect(() => readKnown({ a: { any: 0 } })).toThrow("positive count");
  });

  test("--write only lowers, deterministically", () => {
    const listed: Counts = new Map([
      ["packages/b/lib/x.ts", { any: 2, unknown: 3 }],
      ["packages/a/lib/y.ts", { assertion: 1 }],
    ]);
    const now = countFindings([
      finding("packages/b/lib/x.ts", "any"),
      finding("packages/b/lib/x.ts", "unknown"),
    ]);
    const next = lowered(listed, now);
    expect(next.refused).toEqual([]);
    expect(formatKnown(next.known)).toBe(
      '{\n  "packages/b/lib/x.ts": { "any": 1, "unknown": 1 }\n}\n',
    );
    expect(formatKnown(lowered(next.known, now).known)).toBe(
      formatKnown(next.known),
    );
    const grown = lowered(
      listed,
      countFindings([
        finding("packages/c/lib/z.ts", "any"),
        ...Array.from({ length: 3 }, () =>
          finding("packages/b/lib/x.ts", "any"),
        ),
      ]),
    );
    expect(grown.refused).toEqual([
      "packages/b/lib/x.ts: 3 any, 2 allowed",
      "packages/c/lib/z.ts: 1 any, 0 allowed",
    ]);
    expect(formatKnown(new Map())).toBe("{}\n");
  });
});
