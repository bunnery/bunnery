import { describe, expect, test } from "bun:test";
import { packageFolder, packageName, sections } from "../src/sections";

describe("sections", () => {
  test("each section is a package, in packages/<slug>, named @bunnery/<slug>", () => {
    for (const section of sections) {
      expect(packageFolder(section)).toBe(`packages/${section.slug}`);
      expect(packageName(section)).toBe(`@bunnery/${section.slug}`);
    }
  });
});
