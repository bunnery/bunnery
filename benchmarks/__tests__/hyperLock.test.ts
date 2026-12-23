/**
 * Hyper's framework is vendored source (`hyper/src/hyper/`), copied by its
 * CLI, and pinned by `hyper/hyper.lock.json`: a component version and a
 * SHA-256 per file. This test recomputes every hash, so a hand edit, a
 * formatter pass or a partial update shows as a failure, as does a file the
 * lock does not list or a listed file that is gone.
 */
import type { Buffer } from "node:buffer";
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import { join, relative } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";

/** The vendored app: `hyper.lock.json` and the `src/hyper/` it pins. */
const HYPER_DIR = join(import.meta.dir, "..", "hyper");

/** `hyper.lock.json` as `hyper init` and `hyper update` write it. */
interface HyperLock {
  components: Record<
    string,
    { version: string; files: { path: string; sha256: string }[] }
  >;
}

/** Every file under `dir`, as paths relative to `root` with `/` separators. */
function filesUnder(dir: string, root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(path, root));
    else out.push(relative(root, path).split("\\").join("/"));
  }
  return out;
}

/**
 * What differs between a vendored copy at `root` and its lock: one line per
 * file whose SHA-256 is not the lock's, listed file that is missing, or file
 * under `src/hyper/` the lock does not list. Empty when the copy matches.
 */
async function lockProblems(root: string): Promise<string[]> {
  const lock = JSON.parse(
    await readFile(join(root, "hyper.lock.json"), "utf8"),
  ) as HyperLock;
  const problems: string[] = [];
  const listed = new Set<string>();
  for (const [name, component] of Object.entries(lock.components)) {
    for (const { path, sha256 } of component.files) {
      listed.add(path);
      let bytes: Buffer;
      try {
        bytes = await readFile(join(root, path));
      } catch {
        problems.push(`${name}@${component.version}: ${path} is missing`);
        continue;
      }
      const actual = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
      if (actual !== sha256) {
        problems.push(
          `${name}@${component.version}: ${path} has SHA-256 ${actual}, the lock says ${sha256}`,
        );
      }
    }
  }
  for (const path of filesUnder(join(root, "src", "hyper"), root)) {
    if (!listed.has(path)) problems.push(`${path} is not in hyper.lock.json`);
  }
  return problems;
}

/** Copies of the vendored app the negative controls change. */
const copies: string[] = [];
afterAll(() => {
  for (const dir of copies) rmSync(dir, { recursive: true, force: true });
});

/** A fresh copy of the lock and `src/hyper/`, outside the repository. */
function copyOfHyper(): string {
  const dir = mkdtempSync(join(os.tmpdir(), "hyper-lock-"));
  copies.push(dir);
  cpSync(join(HYPER_DIR, "hyper.lock.json"), join(dir, "hyper.lock.json"));
  cpSync(join(HYPER_DIR, "src", "hyper"), join(dir, "src", "hyper"), {
    recursive: true,
  });
  return dir;
}

describe("hyper.lock.json", () => {
  test("pins the core component, and every vendored file matches its hash", async () => {
    const lock = JSON.parse(
      await readFile(join(HYPER_DIR, "hyper.lock.json"), "utf8"),
    ) as HyperLock;
    expect(lock.components.core?.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(lock.components.core?.files.length).toBeGreaterThan(0);
    expect(await lockProblems(HYPER_DIR)).toEqual([]);
  });

  test("negative control: a copy with one byte changed fails", async () => {
    const dir = copyOfHyper();
    const path = join(dir, "src", "hyper", "core", "router.ts");
    const bytes = await readFile(path);
    bytes[0] = bytes[0] === 0x20 ? 0x21 : 0x20;
    writeFileSync(path, bytes);
    const problems = await lockProblems(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("src/hyper/core/router.ts has SHA-256");
  });

  test("negative control: a missing file and an unlisted file fail", async () => {
    const dir = copyOfHyper();
    const { version } = (
      JSON.parse(
        await readFile(join(dir, "hyper.lock.json"), "utf8"),
      ) as HyperLock
    ).components.core;
    rmSync(join(dir, "src", "hyper", "core", "url.ts"));
    writeFileSync(
      join(dir, "src", "hyper", "core", "extra.ts"),
      "export {};\n",
    );
    expect((await lockProblems(dir)).sort()).toEqual([
      `core@${version}: src/hyper/core/url.ts is missing`,
      "src/hyper/core/extra.ts is not in hyper.lock.json",
    ]);
  });

  test("the unchanged copy passes, so the controls fail for their change alone", async () => {
    expect(await lockProblems(copyOfHyper())).toEqual([]);
  });
});
