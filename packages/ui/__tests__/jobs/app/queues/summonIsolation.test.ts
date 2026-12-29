import { describe, expect, it } from "bun:test";
import {
  isolationDeclaredText,
  isolationRequiredText,
} from "../../../../app/jobs/screens/isolation";
import { summonPolicyRows } from "../../../../app/jobs/screens/queues/panels/summonPolicyText";
import { policyFixture } from "./summonPolicyFixture";

/**
 * A summoner's isolation in words (`app/jobs/screens/isolation.ts`): what a
 * provider declares and what a policy requires, as readable words, never the
 * API's raw values, except a value this build does not know.
 */

/** The raw values a screen must never show for a known value. */
const RAW = /\b(gvisor|microvm|vm|perJob|egress)\b/;

describe("a declared isolation", () => {
  it("reads every boundary, per-job and egress value as words", () => {
    expect(
      isolationDeclaredText({
        boundary: "gvisor",
        perJob: true,
        egress: "restricted",
      }),
    ).toBe("gVisor sandbox, one per job, restricted network access");
    expect(
      isolationDeclaredText({
        boundary: "none",
        perJob: false,
        egress: "open",
      }),
    ).toBe("No boundary, shared by a unit's jobs, open network access");
    for (const boundary of [
      "none",
      "container",
      "gvisor",
      "microvm",
      "vm",
    ] as const) {
      for (const egress of ["none", "restricted", "open"] as const) {
        const text = isolationDeclaredText({ boundary, perJob: true, egress });
        expect(text, `${boundary}/${egress}`).not.toMatch(RAW);
        expect(text).not.toContain(`${boundary},`);
      }
    }
    expect(
      isolationDeclaredText({
        boundary: "microvm",
        perJob: false,
        egress: "none",
      }),
    ).toBe("MicroVM, shared by a unit's jobs, no network access");
    expect(
      isolationDeclaredText({ boundary: "vm", perJob: true, egress: "open" }),
    ).toBe("Virtual machine, one per job, open network access");
  });

  it("says nothing is promised when none is declared", () => {
    expect(isolationDeclaredText(undefined)).toBe(
      "Not declared, so none is promised",
    );
  });

  it("shows a value this build does not know as its raw string", () => {
    expect(
      isolationDeclaredText({
        boundary: "kata",
        perJob: false,
        egress: "metered",
      } as never),
    ).toBe("kata, shared by a unit's jobs, metered network access");
  });
});

describe("a required isolation", () => {
  it("reads the weakest boundary accepted, and per-job and egress only when asked", () => {
    expect(isolationRequiredText(undefined)).toBe("none");
    expect(isolationRequiredText("none")).toBe("any boundary");
    expect(isolationRequiredText("container")).toBe("a container or stronger");
    expect(isolationRequiredText("gvisor")).toBe(
      "a gVisor sandbox or stronger",
    );
    expect(isolationRequiredText("microvm")).toBe(
      "a MicroVM or virtual machine",
    );
    expect(isolationRequiredText("vm")).toBe("a virtual machine or MicroVM");
    expect(isolationRequiredText({ boundary: "container", perJob: true })).toBe(
      "a container or stronger, one per job",
    );
    expect(
      isolationRequiredText({ boundary: "gvisor", egress: "restricted" }),
    ).toBe("a gVisor sandbox or stronger, restricted network access at most");
    expect(
      isolationRequiredText({ boundary: "vm", perJob: true, egress: "none" }),
    ).toBe("a virtual machine or MicroVM, one per job, no network access");
    // Open egress accepts anything, so it adds nothing.
    expect(isolationRequiredText({ boundary: "vm", egress: "open" })).toBe(
      "a virtual machine or MicroVM",
    );
    expect(isolationRequiredText({ boundary: "kata" } as never)).toBe(
      "kata or stronger",
    );
  });
});

describe("the Policy block's isolation row", () => {
  it("reads none, marked default, until the policy sets one", () => {
    const row = summonPolicyRows(policyFixture(), undefined).find(
      (r) => r.id === "require-isolation",
    );
    expect(row?.label).toBe("Isolation required");
    expect(row?.parts.map((p) => p.text)).toEqual(["none"]);
    expect(row?.tag).toBe(true);
    const set = summonPolicyRows(
      policyFixture({
        requireIsolation: { boundary: "gvisor", perJob: true },
        explicit: ["requireIsolation"],
      }),
      undefined,
    ).find((r) => r.id === "require-isolation");
    expect(set?.parts.map((p) => p.text)).toEqual([
      "a gVisor sandbox or stronger, one per job",
    ]);
    expect(set?.tag).toBe(false);
  });
});
