/**
 * The local registry's names: `@bunnery/*` and bunnery's unscoped names are
 * only ever this checkout's, so one it lacks answers 404 instead of npm's
 * copy (a placeholder holds `create-bunnery` there).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, win32 } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import {
  folderName,
  isOwnName,
  pack,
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
