/**
 * `jobsSectionLabels`, `securitySectionLabels` and `docsSectionLabels`, each
 * from its `/<ui>/browser` entry: a host's own side menu, named in its
 * language from one locale's messages without mounting. Each answers every
 * section by id; its English is the UI's own (each UI's generated English
 * has the same text at the same key, so the two cannot drift); a message is
 * formatted as the UI formats it (ICU quoting); one that does not fit is
 * skipped with one warning. Negative controls: a message under a key the
 * UI does not read changes nothing, and a section's English differing from
 * the catalogue's is caught by the drift check.
 */
import { afterAll, afterEach, describe, expect, it, spyOn } from "bun:test";
import { readFileSync } from "node:fs";
import { DOCS_SECTIONS, docsSectionLabels } from "../lib/docs/browser";
import { JOBS_SECTIONS, jobsSectionLabels } from "../lib/jobs/browser";
import {
  SECURITY_SECTIONS,
  securitySectionLabels,
} from "../lib/security/browser";

/** A UI's generated English, by full key. */
function english(ui: string): Record<string, string> {
  return JSON.parse(
    readFileSync(
      new URL(`../lib/${ui}/english.gen.json`, import.meta.url),
      "utf8",
    ),
  ) as Record<string, string>;
}

/** The sections whose English differs from the catalogue's (by full key), for the drift check. */
function drift(
  sections: readonly { id: string; label: string }[],
  namespace: string,
  catalogue: Record<string, string>,
): string[] {
  return sections
    .filter(
      (section) => catalogue[`${namespace}.${section.id}`] !== section.label,
    )
    .map((section) => section.id);
}

/** One UI's row. */
interface Row {
  /** Its name, as in its paths. */
  ui: string;
  /** Its section messages' namespace. */
  namespace: string;
  /** Its sections. */
  sections: readonly { id: string; label: string }[];
  /** Its label function. */
  labels: (
    messages?: Record<string, string>,
  ) => Readonly<Record<string, string>>;
}

const UIS: Row[] = [
  {
    ui: "jobs",
    namespace: "jobs.sections",
    sections: JOBS_SECTIONS,
    labels: jobsSectionLabels,
  },
  {
    ui: "security",
    namespace: "security.sections",
    sections: SECURITY_SECTIONS,
    labels: securitySectionLabels,
  },
  {
    ui: "docs",
    namespace: "docs.sections",
    sections: DOCS_SECTIONS,
    labels: docsSectionLabels,
  },
];

const warnings: string[] = [];
const warn = spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
  warnings.push(args.map(String).join(" "));
});
afterEach(() => {
  warnings.length = 0;
  warn.mockClear();
});
afterAll(() => warn.mockRestore());

describe.each(UIS)(
  "$ui's section labels",
  ({ ui, namespace, sections, labels }) => {
    it("answer every section's English by id, in order, frozen, without messages", () => {
      const shown = labels();
      expect(Object.keys(shown)).toEqual(sections.map((section) => section.id));
      for (const section of sections)
        expect(shown[section.id]).toBe(section.label);
      expect(Object.isFrozen(shown)).toBe(true);
    });

    it("are the UI's own English, at the keys the UI reads", () => {
      expect(drift(sections, namespace, english(ui))).toEqual([]);
    });

    it("negative control: a section whose English the catalogue does not have is caught", () => {
      const changed = sections.map((section, index) =>
        index === 0 ? { ...section, label: `${section.label}!` } : section,
      );
      expect(drift(changed, namespace, english(ui))).toEqual([sections[0]!.id]);
    });

    it("take one locale's message for a section, formatted as the UI formats it, the rest English", () => {
      const [first, second] = sections;
      const shown = labels({
        [`${namespace}.${first!.id}`]: "Vue d''ensemble",
      });
      expect(shown[first!.id]).toBe("Vue d'ensemble");
      expect(shown[second!.id]).toBe(second!.label);
      expect(warnings).toEqual([]);
    });

    it("skip a message that names an argument the English does not have, with one warning", () => {
      const [first] = sections;
      const key = `${namespace}.${first!.id}`;
      const shown = labels({ [key]: "{count} files" });
      expect(shown[first!.id]).toBe(first!.label);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(key);
    });

    it("negative control: a message under a key the UI does not read changes nothing", () => {
      const [first] = sections;
      const shown = labels({ [`${ui}.nav.${first!.id}`]: "Autre" });
      expect(shown).toEqual(labels());
    });
  },
);
