/**
 * The local registry's names: `@bunnery/*` and bunnery's unscoped names are
 * only ever this checkout's, so one it lacks answers 404 instead of npm's
 * copy (a placeholder holds `create-bunnery` there).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import process from "node:process";
import { join, resolve, win32 } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import {
  folderName,
  isOwnName,
  pack,
  PackFailure,
  packFailureReport,
  REPORT_LINES,
  shipsDeclarations,
  startRegistry,
} from "../lib/registry";

const dir = mkdtempSync(join(tmpdir(), "registry-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the local registry", () => {
  it("packs each package into a folder named after it, from a Windows path too", () => {
    const windows = win32.join("D:\\a\\bunnery\\bunnery", "packages", "common");
    expect(windows).toBe("D:\\a\\bunnery\\bunnery\\packages\\common");
    expect(folderName(windows)).toBe("common");
    expect(folderName("/home/ada/bunnery/packages/create-bunnery")).toBe(
      "create-bunnery",
    );
    // The negative control: the `/`-only split it had kept the whole path,
    // which joined under the tarballs' folder names no folder Windows allows.
    expect(windows.replace(/^.*\//, "")).toBe(windows);
    expect(
      win32.join("D:\\t\\registry", windows.replace(/^.*\//, "")),
    ).toContain("registry\\D:");
  });

  it("reports a package that fails to pack once, with its command, exit code and output", async () => {
    // A checkout of one package whose declarations build fails.
    const repo = join(dir, "broken-checkout");
    mkdirSync(join(repo, "packages", "broken"), { recursive: true });
    writeFileSync(
      join(repo, "packages", "broken", "package.json"),
      JSON.stringify({
        name: "@bunnery/broken",
        version: "1.0.0",
        files: ["dts"],
        scripts: {
          "build:types": `${JSON.stringify(process.execPath)} -e "console.log('first line'); console.error('the reason it failed'); process.exit(3)"`,
        },
      }),
    );
    const reports: string[] = [];
    const registry = await startRegistry({
      repo,
      dir: join(dir, "broken-tarballs"),
      declarations: true,
      upstream: "http://127.0.0.1:9",
      report: (message) => reports.push(message),
    });
    try {
      for (let i = 0; i < 2; i++) {
        const answer = await fetch(`${registry.url}@bunnery%2fbroken`);
        expect(answer.status).toBe(500);
        expect(await answer.text()).toContain("the reason it failed");
      }
      const tarball = await fetch(
        `${registry.url}-/checkout/@bunnery/broken/broken-1.0.0.tgz`,
      );
      expect(tarball.status).toBe(500);
    } finally {
      await registry.stop();
    }
    expect(reports).toHaveLength(1);
    const [report = ""] = reports;
    expect(report).toContain("local registry: packing @bunnery/broken failed");
    expect(report).toContain(`  command: ${process.execPath} run build:types`);
    expect(report).toContain(`  in: ${join(repo, "packages", "broken")}`);
    expect(report).toContain("  exit code: 3");
    expect(report).toContain("    first line");
    expect(report).toContain("    the reason it failed");
  });

  it("shows the end of a long output, and says how much was left out", () => {
    const output = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join(
      "\r\n",
    );
    const report = packFailureReport(
      "@bunnery/ui",
      new PackFailure(["bun", "run", "build"], "/c/ui", 1, `${output}\n`),
    );
    const shown = report.split("\n").filter((line) => line.startsWith("    "));
    expect(shown).toHaveLength(REPORT_LINES);
    expect(shown.at(-1)).toBe("    line 100");
    expect(shown[0]).toBe(`    line ${100 - REPORT_LINES + 1}`);
    expect(report).toContain(`the last ${REPORT_LINES} of 100 lines`);
    expect(report).not.toContain("\r");
    expect(
      packFailureReport("@bunnery/x", new Error("still names workspace:^")),
    ).toBe(
      "local registry: packing @bunnery/x failed: still names workspace:^",
    );
  });

  it("knows bunnery's names", () => {
    expect(isOwnName("@bunnery/create")).toBe(true);
    expect(isOwnName("create-bunnery")).toBe(true);
    expect(isOwnName("create-vite")).toBe(false);
  });

  it("answers 404 for one of ours the checkout lacks, and never asks npm", async () => {
    let asked = 0;
    const upstream = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => {
        asked++;
        return Response.json({ name: "from-upstream" });
      },
    });
    const real = await startRegistry({
      repo: resolve(import.meta.dir, "../.."),
      dir,
      upstream: `http://127.0.0.1:${upstream.port}`,
    });
    try {
      expect((await fetch(`${real.url}@bunnery/not-a-package`)).status).toBe(
        404,
      );
      // create-bunnery, the shim, is this checkout's too: served from it
      // when the checkout has it, and 404 (never npm's) when it does not.
      const shim = await fetch(`${real.url}create-bunnery`);
      if (
        await Bun.file(
          resolve(
            import.meta.dir,
            "../../packages/create-bunnery/package.json",
          ),
        ).exists()
      ) {
        const document = (await shim.json()) as {
          versions: Record<string, { dist: { tarball: string } }>;
        };
        const [version] = Object.values(document.versions);
        expect(version?.dist.tarball).toStartWith(
          `${real.url}-/checkout/create-bunnery/`,
        );
        expect((await fetch(version!.dist.tarball)).status).toBe(200);
      } else {
        expect(shim.status).toBe(404);
      }
      expect(asked).toBe(0);
      // Negative control: a name not ours goes upstream.
      expect(await (await fetch(`${real.url}left-pad`)).json()).toEqual({
        name: "from-upstream",
      });
      expect(asked).toBe(1);
    } finally {
      await real.stop();
      await upstream.stop(true);
    }
  });

  it("packs a package's declarations when asked, and leaves the checkout as it was", async () => {
    const folder = resolve(import.meta.dir, "../../packages/contract");
    expect(
      shipsDeclarations({
        scripts: { "build:types": "x" },
        files: ["dts", "lib"],
      }),
    ).toBe(true);
    expect(shipsDeclarations({ scripts: {}, files: ["dts", "lib"] })).toBe(
      false,
    );
    const had = existsSync(join(folder, "dts"));
    /** The files of a tarball that are declarations. */
    const declarations = async (file: string) =>
      (await new Response(Bun.spawn(["tar", "-tzf", file]).stdout).text())
        .split("\n")
        .filter((line) => line.startsWith("package/dts/"));
    const built = await pack(folder, join(dir, "with"), { declarations: true });
    expect(
      await declarations(join(dir, "with", "contract", built.file)),
    ).toContain("package/dts/index.d.ts");
    expect(existsSync(join(folder, "dts"))).toBe(had);
    // Negative control: by default a tarball has none, unless the checkout had them.
    const plain = await pack(folder, join(dir, "without"));
    expect(
      (await declarations(join(dir, "without", "contract", plain.file)))
        .length > 0,
    ).toBe(had);
  }, 60_000);
});
