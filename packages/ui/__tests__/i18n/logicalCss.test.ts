/**
 * The physical-CSS guard: the apps' stylesheets use logical sides
 * (`margin-inline-start`, `padding-inline-end`, `inset-inline-start`,
 * `border-inline-start`, `text-align: start`), which follow the reading
 * direction, never physical ones (`margin-left`, `left:`, `text-align:
 * right`), which stay put when a page turns right to left. Reads
 * `app/**\/*.css` with comments stripped.
 *
 * The stylesheets not yet moved are listed in {@link KNOWN_PHYSICAL}.
 * **The list may only shrink**: a stylesheet not on it fails on its first
 * physical side, and a listed one with none left fails until it is taken
 * off the list. To move one: write each rule's logical form (the guard's
 * message names it), run this test, and delete the file's line here.
 */
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { physicalCss } from "./scan";

const ROOT = join(import.meta.dir, "..", "..");

/** The stylesheets still holding physical sides, measured when the guard landed (67 rules in 19 files). Only shrinks. */
const KNOWN_PHYSICAL: readonly string[] = [
  "app/docs/screens/docs/http/http.css",
  "app/docs/screens/docs/schema/schema.css",
  "app/docs/screens/docs/ws/ws.css",
  "app/jobs/screens/job/job.css",
  "app/jobs/screens/logs/logs.css",
  "app/jobs/screens/providers/providers.css",
  "app/jobs/screens/queues/panels/jobDefaults/jobDefaults.css",
  "app/jobs/screens/runners/runners.css",
  "app/jobs/screens/workers/actions/workerActions.css",
  "app/jobs/screens/workers/workers.css",
  "app/kit/charts/charts.css",
  "app/kit/components/components.css",
  "app/kit/idle/idle.css",
  "app/kit/styles/base.css",
  "app/security/analytics/analytics.css",
  "app/security/screens/policies/policies.css",
  "app/security/screens/services/services.css",
  "app/security/screens/sessions/sessions.css",
  "app/security/security.css",
];

describe("the physical-CSS guard", () => {
  // Reads every source file: the three guard files take 2.8 s together alone,
  // and the hard-coded-text case went past bun:test's 5 s once in the parallel suite.
  it("finds no physical side outside the stylesheets still listed", async () => {
    const known = new Set(KNOWN_PHYSICAL);
    const fresh: string[] = [];
    const cleaned: string[] = [];
    const files = [
      ...new Bun.Glob("app/**/*.css").scanSync({ cwd: ROOT }),
    ].toSorted();
    for (const file of files) {
      const found = physicalCss(await Bun.file(join(ROOT, file)).text());
      if (found.length > 0 && !known.has(file)) {
        fresh.push(
          ...found.map(
            (each) => `${file}:${each.line} ${each.text}: use ${each.kind}`,
          ),
        );
      }
      if (found.length === 0 && known.has(file)) cleaned.push(file);
    }
    expect(
      fresh,
      "physical sides mirror wrongly from right to left: write the logical form",
    ).toEqual([]);
    expect(
      cleaned,
      "these stylesheets have no physical side any more: delete them from KNOWN_PHYSICAL",
    ).toEqual([]);
  }, 60_000);

  it("lists only files that exist", async () => {
    const missing: string[] = [];
    for (const file of KNOWN_PHYSICAL) {
      if (!(await Bun.file(join(ROOT, file)).exists())) missing.push(file);
    }
    expect(missing, "delete these from KNOWN_PHYSICAL").toEqual([]);
  });

  describe("its scanner (negative controls)", () => {
    it("finds each kind of physical side, and none in a comment", () => {
      const planted = `.a { margin-left: 4px; padding-right: 2px; }
.b { border-left: 1px solid; border-top-right-radius: 4px; }
.c { position: absolute; left: 0; text-align: right; float: left; }
.d { transform: translateX(100%); background-position: right 4px center; }
/* margin-left: 0; */`;
      expect(physicalCss(planted).map((each) => each.text)).toEqual([
        "margin-left:",
        "padding-right:",
        "border-left:",
        "border-top-right-radius:",
        "left:",
        "text-align: right",
        "float: left",
        "translateX(",
        "background-position: right",
      ]);
    });

    it("finds none in the logical forms", () => {
      const logical = `.a { margin-inline-start: 4px; padding-inline-end: 2px; }
.b { border-inline-start: 1px solid; border-start-end-radius: 4px; }
.c { position: absolute; inset-inline-start: 0; text-align: end; }`;
      expect(physicalCss(logical)).toEqual([]);
    });
  });
});
