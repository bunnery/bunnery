/**
 * The security UI's `sections` option: checked by one function for
 * `securityUi()` and `mountSecurityUi`, each section id on unless `false`,
 * and the words of each refusal.
 */
import { ConfigError } from "@bunnery/common";
import { describe, expect, it } from "bun:test";
import {
  resolveSecuritySections,
  SECURITY_SECTIONS,
} from "../../../lib/security/browser/sections";
import { fixtureSecurityUi, fetchSecurityShell } from "./helpers";

/** `resolveSecuritySections` with a plain `Error`. */
const check = (value: unknown) =>
  resolveSecuritySections(value as never, (message) => new Error(message));

describe("resolveSecuritySections", () => {
  it("is every section on when unset, by the nav's ids", () => {
    const sections = check(undefined);
    expect(Object.keys(sections)).toEqual(
      SECURITY_SECTIONS.map((section) => section.id),
    );
    expect(Object.values(sections).every(Boolean)).toBe(true);
    expect(Object.isFrozen(sections)).toBe(true);
  });

  it("turns off what is false, and takes undefined as on", () => {
    const sections = check({ bans: false, audit: true, agents: undefined });
    expect(sections.bans).toBe(false);
    expect(sections.audit).toBe(true);
    expect(sections.agents).toBe(true);
  });

  it("refuses each mistake in its own words", () => {
    const ids = SECURITY_SECTIONS.map((section) => section.id).join(", ");
    for (const [value, message] of [
      ["bans", "sections must be an object of section ids and booleans"],
      [["bans"], "sections must be an object of section ids and booleans"],
      [null, "sections must be an object of section ids and booleans"],
      [{ overview: false }, `sections.overview is not a section: use ${ids}`],
      [{ bans: "no" }, "sections.bans must be a boolean"],
      [
        Object.fromEntries(SECURITY_SECTIONS.map((s) => [s.id, false])),
        "sections: at least one section must be on",
      ],
    ] as const) {
      expect(() => check(value)).toThrow(message);
    }
  });
});

describe("securityUi() sections", () => {
  it("hands the browser every id with its setting", async () => {
    const ui = fixtureSecurityUi({ sections: { bans: false } });
    expect(ui.config.sections?.bans).toBe(false);
    expect(ui.config.sections?.analytics).toBe(true);
    const { shell } = await fetchSecurityShell(ui.router, "/");
    expect(
      (shell.config as { sections: Record<string, boolean> }).sections.bans,
    ).toBe(false);
  });

  it("refuses a bad one with ConfigError", () => {
    expect(() =>
      fixtureSecurityUi({ sections: { nope: false } as never }),
    ).toThrow(ConfigError);
    expect(() =>
      fixtureSecurityUi({ sections: { nope: false } as never }),
    ).toThrow("sections.nope is not a section");
  });
});
