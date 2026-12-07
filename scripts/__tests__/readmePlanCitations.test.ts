import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";

/**
 * The package READMEs never cite the plans the packages were built from
 * (#1010). A README ships on npm and the documentation site's reference
 * pages quote it word for word, so "(plan Q8)", "the plan's evidence E2" or
 * a link into `docs/plans/` reaches readers who have none of those
 * documents. Each package's own guard (`__tests__/messages.test.ts`, where
 * it has one) covers its code's strings; this covers every README.
 */

const REPO = join(import.meta.dir, "../..");

/**
 * A plan citation in prose: "plan §3.5", "(plan Q8)", "the plan's evidence
 * E15", "storage.md §4", a link into `docs/plans/`, a "sub-plan", or a PR
 * name such as "PR-AN". Not "§" alone (READMEs cite RFC sections) and not
 * "the plan's" alone (a hosting plan's limits).
 */
const PLAN_CITATION =
  /\bplan §|\bplan [QR]\d|\bevidence E\d|\b[\w-]+\.md §|docs\/plans\/|\bsub-plan\b|\bPR-[A-Z][A-Z0-9]*\b/;

/** The lines of `text` that cite a plan, numbered from 1. */
function citations(text: string): string[] {
  return text
    .split("\n")
    .flatMap((line, index) =>
      PLAN_CITATION.test(line) ? [`${index + 1}: ${line.trim()}`] : [],
    );
}

describe("package READMEs cite no plan (#1010)", () => {
  it("the scan finds each kind of citation and passes ordinary prose (negative control)", () => {
    const cited = [
      "on a Nest application (bun-security plan §3.5).",
      "overloads, planned separately (plan Q8).",
      "is set (the plan's evidence E2).",
      "the code ([bun-security plan, storage.md §4](x)).",
      "no driver ([sub-plan](../../docs/plans/bun-auth/sql-adapter.md)).",
      "refused (PR-AN).",
    ];
    const plain = [
      "It follows RFC 9111 §5.2:",
      "writes fail at the plan's size limit",
      "the free plan allows 100,000 reads a day.",
      "const plan = await driver.syncSchema({ dryRun: true });",
      "see the bun-security README's Rate limits section",
    ];
    expect(citations(cited.join("\n"))).toHaveLength(cited.length);
    expect(citations(plain.join("\n"))).toEqual([]);
  });

  it("no package README cites a plan", async () => {
    const found: string[] = [];
    const packages = readdirSync(join(REPO, "packages"), {
      withFileTypes: true,
    }).filter((entry) => entry.isDirectory());
    for (const entry of packages) {
      const readme = Bun.file(join(REPO, "packages", entry.name, "README.md"));
      if (!(await readme.exists())) {
        continue;
      }
      for (const line of citations(await readme.text())) {
        found.push(`packages/${entry.name}/README.md:${line}`);
      }
    }
    expect(packages.length).toBeGreaterThanOrEqual(10);
    expect(found).toEqual([]);
  });
});
