/**
 * `./partners` loads without the optional peer @bunnery/cache: its run-time
 * import graph, bundled for Bun with every package left external, names
 * no `@bunnery/cache` module. The control: `./sealing`, which needs it,
 * does name it.
 */
import { describe, expect, it } from "bun:test";

/** The bare packages `entry` imports at run time. */
async function packagesOf(entry: string): Promise<string[]> {
  const built = await Bun.build({
    entrypoints: [new URL(entry, import.meta.url).pathname],
    target: "bun",
    packages: "external",
  });
  expect(built.success).toBe(true);
  const text = await built.outputs[0].text();
  return [
    ...new Set(
      [...text.matchAll(/from\s*"(@?[^"./][^"]*)"/g)].map((match) => match[1]),
    ),
  ];
}

describe("./partners and the optional peers", () => {
  it("never imports @bunnery/cache", async () => {
    const imported = await packagesOf("../../lib/partners/index.ts");
    expect(imported).toContain("@bunnery/common");
    expect(
      imported.filter((name) => name.startsWith("@bunnery/cache")),
    ).toEqual([]);
  });

  it("the control: ./sealing does", async () => {
    const imported = await packagesOf("../../lib/sealing/index.ts");
    expect(imported.some((name) => name.startsWith("@bunnery/cache"))).toBe(
      true,
    );
  });
});
