/**
 * The tarball: every template file ships, under the name it is stored
 * with, and nothing the repository keeps for itself (`.compose/`).
 */
import { resolve, sep, win32 } from "node:path";
import { Glob } from "bun";
import { describe, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dir, "..");

/**
 * `path` with `/` between its folders, as a tarball names it: Bun's `Glob`
 * answers with the system's separator, `\` on Windows.
 */
function slashed(path: string, separator: string = sep): string {
  return path.split(separator).join("/");
}

/** The paths `bun pm pack` would put in the tarball. */
async function packed(): Promise<string[]> {
  const proc = Bun.spawn(
    ["bun", "pm", "pack", "--dry-run", "--ignore-scripts"],
    {
      cwd: ROOT,
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const out = await new Response(proc.stdout).text();
  expect(await proc.exited).toBe(0);
  return [...out.matchAll(/^packed \S+ (.+)$/gm)].map((m) =>
    (m[1] ?? "").trim(),
  );
}

describe("the tarball", () => {
  it("holds every template file, the dotless ones included, and no in-repo app", async () => {
    const tarball = new Set(await packed());
    const templates = [
      ...new Glob("templates/**/*").scanSync({ cwd: ROOT, dot: true }),
    ].map((path) => slashed(path));
    expect(templates.length).toBeGreaterThan(10);
    expect(templates.filter((path) => !tarball.has(path))).toEqual([]);
    expect(tarball.has("templates/shared/gitignore")).toBe(true);
    expect(tarball.has("templates/shared/gitattributes")).toBe(true);
    expect(tarball.has("templates/shared/bunfig")).toBe(true);
    expect([...tarball].filter((path) => path.startsWith(".compose"))).toEqual(
      [],
    );
  });

  it("is compared by its own paths, `/` between folders, on Windows too", () => {
    expect(slashed(win32.join("templates", "shared", "gitignore"), "\\")).toBe(
      "templates/shared/gitignore",
    );
    expect(slashed("templates/shared/gitignore", "/")).toBe(
      "templates/shared/gitignore",
    );
  });

  it("negative control: a file outside `files` is not in it", async () => {
    expect((await packed()).includes("consumer-check.json")).toBe(false);
  });
});
