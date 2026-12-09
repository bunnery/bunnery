import type { EntryRecord, ExplainBaseline } from "../aot-explain";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, describe, expect, it } from "bun:test";
import {
  compareBaselines,
  defaultEntries,
  main,
  parseArgs,
  parseDiagnostics,
  parseRows,
  parseShare,
  rawNames,
  recordOf,
  selectEntries,
} from "../aot-explain";

const scratch = mkdtempSync(join(tmpdir(), "aot-explain-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A ranked place as `--explain=json` prints it, with the fields the script reads. */
function row(fields: {
  level: "warn" | "note";
  why?: string;
  file: string;
  line: number;
  accesses: number;
  inDependency?: boolean;
  runs?: string;
}): string {
  return JSON.stringify({
    rank: 1,
    level: fields.level,
    runs: fields.runs ?? "in-loop",
    reason: "unknown-object",
    file: fields.file,
    line: fields.line,
    column: 3,
    inDependency: fields.inDependency ?? false,
    source: "x.y",
    message: "m",
    fix: "f",
    url: "u",
    ...(fields.why === undefined ? {} : { why: fields.why }),
    accesses: fields.accesses,
  });
}

/** The `--explain` text of a run: shares, diagnostics, the exit and Bun's revision. */
function text(options: {
  /** Our code's share, as `[percent, fullSpeed, total]`. */
  own?: [string, string, string];
  /** The packages' share, as `[percent, fullSpeed, total]`. */
  deps?: [string, string, string];
  diagnostics?: string[];
  exit?: number;
}): string {
  return [
    ...(options.diagnostics ?? []),
    "These lines make your compiled program slower, worst first.",
    ...(options.own === undefined
      ? []
      : [
          `${options.own[0]} of property accesses in your code run at full speed (${options.own[1]} of ${options.own[2]}), not counting those that need no fix.`,
        ]),
    ...(options.deps === undefined
      ? []
      : [
          `${options.deps[0]} of property accesses in packages run at full speed (${options.deps[1]} of ${options.deps[2]}).`,
        ]),
    "✓ No type errors in 12 files",
    `exit ${options.exit ?? 0}`,
    "bun 1.4.6-canary.1+test",
    "",
  ].join("\n");
}

/** The `--explain=json` output of a run: the totals line, then the rows. */
function json(rows: string[]): string {
  return [
    `{"accesses":{"byName":1,"tested":0,"free":7},"causes":${rows.length}}`,
    ...rows,
    "",
  ].join("\n");
}

describe("parsing", () => {
  it("reads both shares, with thousands separators, or none", () => {
    const out = text({ own: ["100%", "7", "7"] });
    expect(
      parseShare(
        "59% of property accesses in your code run at full speed (6,178 of 10,464), not counting",
        "your code",
      ),
    ).toEqual({ percent: 59, fullSpeed: 6178, total: 10464 });
    expect(
      parseShare(
        "44.9% of property accesses in packages run at full speed (1,320 of 2,935).",
        "packages",
      ),
    ).toEqual({ percent: 44.9, fullSpeed: 1320, total: 2935 });
    expect(parseShare(out, "packages")).toBeNull();
  });

  it("keeps our code's diagnostics by code, as repo paths, and drops node_modules'", () => {
    expect(
      parseDiagnostics(
        "common",
        [
          "lib/BunRouter.ts(253,36): warning TS100099: This path names x",
          "lib/utils/expressPath.ts(655,17): warning TS100058: the pattern",
          "../contract/lib/issues.ts(125,14): warning TS100058: the pattern",
          "../contract/lib/issues.ts(99,14): warning TS100058: the pattern",
          "../../node_modules/ip-regex/index.js(25,22): warning TS100058: the pattern",
          "lib/a.ts(1,1): error TS2322: not a build diagnostic",
        ].join("\n"),
      ),
    ).toEqual({
      TS100058: [
        "packages/common/lib/utils/expressPath.ts:655",
        "packages/contract/lib/issues.ts:99",
        "packages/contract/lib/issues.ts:125",
      ],
      TS100099: ["packages/common/lib/BunRouter.ts:253"],
    });
  });

  it("counts our code's warnings, notes and causes, not the packages'", () => {
    expect(
      parseRows(
        "nest",
        json([
          row({
            level: "warn",
            why: "changed-shape",
            file: "lib/interceptors.ts",
            line: 482,
            accesses: 406,
          }),
          row({
            level: "note",
            why: "changed-shape",
            file: "../common/lib/x.ts",
            line: 3,
            accesses: 4,
          }),
          row({
            level: "note",
            file: "lib/y.ts",
            line: 9,
            accesses: 2,
            runs: "once",
          }),
          row({
            level: "warn",
            why: "property-read",
            file: "../../node_modules/z/i.js",
            line: 1,
            accesses: 99,
            inDependency: true,
          }),
        ]),
      ),
    ).toEqual({
      warnings: [
        {
          where: "packages/nest/lib/interceptors.ts:482",
          cause: "changed-shape",
          runs: "in-loop",
          accesses: 406,
        },
      ],
      notes: 2,
      causes: {
        "(unranked)": { places: 1, accesses: 2 },
        "changed-shape": { places: 2, accesses: 410 },
      },
    });
  });

  it("records an entry with its exit status and Bun's revision", () => {
    const record = recordOf(
      { label: "@bunnery/contract", pkg: "contract", file: "lib/index.ts" },
      { text: text({ own: ["100%", "7", "7"], exit: 0 }), json: json([]) },
      "fallback",
    );
    expect(record.exit).toBe(0);
    expect(record.bunRevision).toBe("1.4.6-canary.1+test");
  });
});

describe("entries", () => {
  const all = defaultEntries();

  it("are every package's root and @bunnery/ui's three UIs", () => {
    const labels = all.map((entry) => entry.label);
    expect(labels).toContain("@bunnery/common");
    expect(labels).toContain("@bunnery/ui");
    expect(labels.slice(-3)).toEqual([
      "@bunnery/ui/jobs",
      "@bunnery/ui/security",
      "@bunnery/ui/docs",
    ]);
    expect(all.find((e) => e.label === "@bunnery/ui/jobs")?.file).toBe(
      "lib/jobs/index.ts",
    );
  });

  it("are picked by package, entry or label, and an unknown one is refused", () => {
    expect(selectEntries(all, ["ui"]).map((e) => e.label)).toEqual([
      "@bunnery/ui",
      "@bunnery/ui/jobs",
      "@bunnery/ui/security",
      "@bunnery/ui/docs",
    ]);
    expect(
      selectEntries(all, ["ui/docs", "@bunnery/common"]).map((e) => e.label),
    ).toEqual(["@bunnery/common", "@bunnery/ui/docs"]);
    expect(() => selectEntries(all, ["nope"])).toThrow(/no entry named nope/);
  });

  it("parses the options, and refuses an unknown one", () => {
    expect(parseArgs(["common", "--compare", "--from", "d"], "/r")).toEqual({
      selectors: ["common"],
      compare: true,
      from: "d",
      baseline: "/r/baselines/aot-explain.json",
    });
    expect(() => parseArgs(["--nope"])).toThrow(/unknown option/);
    expect(() => parseArgs(["--raw"])).toThrow(/needs a value/);
  });
});

/** A record with the given changes. */
function record(changes: Partial<EntryRecord> = {}): EntryRecord {
  return {
    pkg: "common",
    file: "lib/index.ts",
    bunRevision: "r1",
    exit: 0,
    ownCode: { percent: 59, fullSpeed: 6178, total: 10464 },
    packages: null,
    warnings: [
      {
        where: "packages/common/lib/a.ts:1",
        cause: "changed-shape",
        runs: "in-loop",
        accesses: 5,
      },
    ],
    notes: 10,
    causes: { "changed-shape": { places: 3, accesses: 20 } },
    diagnostics: { TS100099: ["packages/common/lib/BunRouter.ts:253"] },
    ...changes,
  };
}

describe("compareBaselines", () => {
  it("says nothing moved when nothing did", () => {
    expect(
      compareBaselines(
        { "@bunnery/common": record() },
        { "@bunnery/common": record() },
      ),
    ).toEqual(["@bunnery/common: nothing moved"]);
  });

  it("names every figure that moved", () => {
    expect(
      compareBaselines(
        { "@bunnery/common": record(), "@bunnery/sql": record() },
        {
          "@bunnery/common": record({
            bunRevision: "r2",
            ownCode: { percent: 60, fullSpeed: 6200, total: 10400 },
            warnings: [
              {
                where: "packages/common/lib/b.ts:2",
                cause: "outside-caller",
                runs: "per-call",
                accesses: 7,
              },
            ],
            notes: 8,
            causes: { "outside-caller": { places: 1, accesses: 7 } },
            diagnostics: {},
          }),
          "@bunnery/new": record(),
        },
      ),
    ).toEqual([
      "@bunnery/common:",
      "  bun: r1 → r2",
      "  your code at full speed: 59% (6,178 of 10,464) → 60% (6,200 of 10,400)",
      "    new warning: packages/common/lib/b.ts:2 outside-caller per-call (7)",
      "    warning gone: packages/common/lib/a.ts:1 changed-shape (5)",
      "  notes: 10 → 8 (-2)",
      "  changed-shape: places 3 → 0 (-3), accesses 20 → 0 (-20)",
      "  outside-caller: places 0 → 1 (+1), accesses 0 → 7 (+7)",
      "  TS100099 gone: packages/common/lib/BunRouter.ts:253",
      "@bunnery/new: not in the baseline",
      "@bunnery/sql: not run",
    ]);
  });
});

describe("the command", () => {
  const entry = {
    label: "@bunnery/contract",
    pkg: "contract",
    file: "lib/index.ts",
  };

  /** A `--from` directory holding one run of @bunnery/contract. */
  function from(name: string, runText: string, runJson: string): string {
    const dir = join(scratch, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, rawNames(entry).text), runText);
    writeFileSync(join(dir, rawNames(entry).json), runJson);
    return dir;
  }

  it("writes the baseline, then reports what moved and writes nothing", async () => {
    const baseline = join(scratch, "baseline.json");
    const lines: string[] = [];
    const first = from(
      "first",
      text({ own: ["100%", "7", "7"] }),
      json([
        row({
          level: "note",
          why: "builtin-property",
          file: "lib/a.ts",
          line: 1,
          accesses: 1,
        }),
      ]),
    );
    expect(
      await main(
        ["contract", "--from", first, "--baseline", baseline],
        undefined,
        (l) => lines.push(l),
      ),
    ).toBe(0);
    const written = JSON.parse(
      readFileSync(baseline, "utf8"),
    ) as ExplainBaseline;
    expect(written.entries["@bunnery/contract"]?.notes).toBe(1);

    const second = from(
      "second",
      text({ own: ["100%", "8", "8"] }),
      json([
        row({
          level: "note",
          why: "builtin-property",
          file: "lib/a.ts",
          line: 1,
          accesses: 1,
        }),
        row({
          level: "warn",
          why: "changed-shape",
          file: "lib/b.ts",
          line: 4,
          accesses: 3,
        }),
      ]),
    );
    lines.length = 0;
    expect(
      await main(
        ["contract", "--from", second, "--baseline", baseline, "--compare"],
        undefined,
        (l) => lines.push(l),
      ),
    ).toBe(0);
    expect(lines).toContain(
      "  your code at full speed: 100% (7 of 7) → 100% (8 of 8)",
    );
    expect(lines).toContain("  warnings: 0 → 1 (+1)");
    expect(readFileSync(baseline, "utf8")).toBe(
      `${JSON.stringify(written, null, 2)}\n`,
    );
  });

  it("exits 1 for a run that did not complete, and 2 for bad usage", async () => {
    const broken = from("broken", text({ exit: 1 }), "error: no totals\n");
    const quiet = () => undefined;
    expect(
      await main(
        ["contract", "--from", broken, "--baseline", join(scratch, "b2.json")],
        undefined,
        quiet,
      ),
    ).toBe(1);
    expect(await main(["--nope"], undefined, quiet)).toBe(2);
    expect(await main(["nope"], undefined, quiet)).toBe(2);
  });

  it("reads a real run of Bun's checker", async () => {
    const baseline = join(scratch, "live.json");
    const lines: string[] = [];
    expect(
      await main(["contract", "--baseline", baseline], undefined, (l) =>
        lines.push(l),
      ),
    ).toBe(0);
    const live = (JSON.parse(readFileSync(baseline, "utf8")) as ExplainBaseline)
      .entries["@bunnery/contract"];
    expect(live?.exit).toBe(0);
    expect(live?.ownCode?.total).toBeGreaterThan(0);
    expect(live?.bunRevision).toBe(
      Bun.spawnSync([process.execPath, "--revision"]).stdout.toString().trim(),
    );
  }, 120_000);
});
