/**
 * What `scaffold()` writes: only into a new or empty directory unless
 * forced, nothing with `dryRun`, dotfiles under their real names, and never
 * outside the app's directory.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import { ScaffoldError } from "../lib/errors";
import { packageNameFor, scaffold } from "../lib/scaffold";

const scratch = mkdtempSync(join(tmpdir(), "create-writes-"));
// Windows can hold a folder a moment after the process using it ends (EBUSY).
afterAll(() =>
  rmSync(scratch, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  }),
);

let apps = 0;
/** A fresh path under the scratch folder. */
const fresh = () => join(scratch, `app-${apps++}`);

/** The `ScaffoldError` `promise` rejects with; anything else fails the test. */
async function rejection<Result>(
  promise: Promise<Result>,
): Promise<ScaffoldError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ScaffoldError) return error;
    throw error;
  }
  throw new Error("it did not reject");
}

describe("scaffold() writes", () => {
  it("every file into a new directory, with .gitignore under its real name", async () => {
    const directory = fresh();
    const result = await scaffold({ directory });
    expect(result.written).toBe(true);
    for (const path of result.files)
      expect(existsSync(join(directory, path))).toBe(true);
    expect(existsSync(join(directory, ".gitignore"))).toBe(true);
    expect(existsSync(join(directory, "gitignore"))).toBe(false);
    expect(readFileSync(join(directory, ".gitignore"), "utf8")).toContain(
      ".env",
    );
  });

  // Git for Windows checks text out with CRLF by default (core.autocrlf),
  // which the app's own `format:check` and `check:client` refuse. The app's
  // `.gitattributes` keeps a clone LF; without it a clone is CRLF.
  it("a .gitattributes that keeps a clone of the app LF under core.autocrlf", async () => {
    const directory = fresh();
    await scaffold({ directory });
    expect(readFileSync(join(directory, ".gitattributes"), "utf8")).toContain(
      "* text=auto eol=lf",
    );
    expect(existsSync(join(directory, "gitattributes"))).toBe(false);
    const cloned = (keepAttributes: boolean): string => {
      const repo = `${directory}-${keepAttributes ? "kept" : "dropped"}`;
      cpSync(directory, repo, { recursive: true });
      if (!keepAttributes) rmSync(join(repo, ".gitattributes"));
      const git = (cwd: string, ...args: string[]) => {
        const run = Bun.spawnSync(
          [
            "git",
            "-c",
            "user.name=test",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgsign=false",
            ...args,
          ],
          { cwd, stderr: "pipe" },
        );
        expect(run.exitCode, run.stderr.toString()).toBe(0);
      };
      git(repo, "init", "-q");
      git(repo, "add", ".");
      git(repo, "commit", "-q", "-m", "app");
      git(
        scratch,
        "-c",
        "core.autocrlf=true",
        "clone",
        "-q",
        repo,
        `${repo}-clone`,
      );
      return readFileSync(join(`${repo}-clone`, "src", "app.ts"), "utf8");
    };
    expect(cloned(true)).not.toContain("\r");
    // Negative control: the same app without it is checked out with CRLF.
    expect(cloned(false)).toContain("\r\n");
    // Six git processes; on a Windows runner they take longer than bun:test's 5 s.
  }, 60_000);

  it("nothing with dryRun, and says what it would write", async () => {
    const directory = fresh();
    const result = await scaffold({ directory, dryRun: true });
    expect(result.written).toBe(false);
    expect(result.files).toContain("src/app.ts");
    expect(existsSync(directory)).toBe(false);
  });

  it("into an empty directory", async () => {
    const directory = fresh();
    mkdirSync(directory);
    expect((await scaffold({ directory })).written).toBe(true);
  });

  it("refuses a directory with files in it, and writes nothing there", async () => {
    const directory = fresh();
    mkdirSync(directory);
    writeFileSync(join(directory, "notes.txt"), "mine");
    const error = await rejection(scaffold({ directory }));
    expect(error.code).toBe("not-empty");
    expect(error.message).toContain("--force");
    expect(readdirSync(directory)).toEqual(["notes.txt"]);
  });

  it("with force, writes over the app's files and leaves the others", async () => {
    const directory = fresh();
    mkdirSync(join(directory, "src"), { recursive: true });
    writeFileSync(join(directory, "notes.txt"), "mine");
    writeFileSync(join(directory, "src/app.ts"), "old");
    await scaffold({ directory, force: true });
    expect(readFileSync(join(directory, "notes.txt"), "utf8")).toBe("mine");
    expect(readFileSync(join(directory, "src/app.ts"), "utf8")).toContain(
      "createApp",
    );
  });

  it("refuses a file in the directory's place", async () => {
    const directory = fresh();
    writeFileSync(directory, "a file");
    expect((await rejection(scaffold({ directory }))).code).toBe(
      "bad-directory",
    );
  });

  it("negative control: refuses a directory that climbs out with ..", async () => {
    const error = await rejection(
      scaffold({ directory: "../escape", cwd: scratch }),
    );
    expect(error.code).toBe("bad-directory");
    expect(existsSync(join(scratch, "..", "escape"))).toBe(false);
  });

  it("names the package after the directory, made a valid name, and says so", async () => {
    const result = await scaffold({
      directory: join(scratch, "My App!"),
      dryRun: true,
    });
    expect(result.name).toBe("my-app");
    expect(result.renamedFrom).toBe("My App!");
    expect(
      (await scaffold({ directory: fresh(), dryRun: true })).renamedFrom,
    ).toBeUndefined();
    expect(packageNameFor("_x")).toBe("x");
    expect(packageNameFor("...")).toBe("app");
  });
});
