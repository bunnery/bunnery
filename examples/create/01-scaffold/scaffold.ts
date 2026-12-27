/**
 * Making an app from a script: `scaffold()`, and every refusal it makes.
 *
 * ```bash
 * bun 01-scaffold/scaffold.ts
 * ```
 *
 * - `scaffold()` writes files only. Installing the dependencies, generating
 *   the typed client's map and `git init` are the command's steps, so a
 *   script that calls it runs `bun install` in the app itself.
 * - It checks everything before it writes anything: a refusal leaves the
 *   directory as it found it. Each refusal is a `ScaffoldError` whose `code`
 *   says which.
 * - A package or base this version cannot make yet is refused with
 *   `not-available`, and a dry run is how a script finds out which.
 * - The apps here go in a temporary folder, removed at the end. Nothing is
 *   installed.
 */
import type { ScaffoldErrorCode } from "@bunnery/create";
import {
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
import process from "node:process";
import {
  BASE_NAMES,
  isModuleName,
  MODULE_NAMES,
  scaffold,
  ScaffoldError,
} from "@bunnery/create";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("scaffold(): an app from a script");

const root = mkdtempSync(join(tmpdir(), "create-example-"));
const own = z
  .object({ version: z.string() })
  .parse(
    await Bun.file(
      new URL(import.meta.resolve("@bunnery/create/package.json")),
    ).json(),
  );

/** The keys of an env file, in order. */
const keysOf = (text: string) =>
  [...text.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]);

/** The code of the `ScaffoldError` `run` rejects with, or `"none"`. */
async function codeOf<Result>(
  run: () => Promise<Result>,
): Promise<ScaffoldErrorCode | "none"> {
  try {
    await run();
    return "none";
  } catch (error) {
    if (error instanceof ScaffoldError) return error.code;
    throw error;
  }
}

try {
  step("a dry run says what it would write, and writes nothing");
  const planned = await scaffold({
    directory: join(root, "planned"),
    dryRun: true,
  });
  show("files", planned.files);
  checkEqual("nothing written", planned.written, false);
  checkEqual("no directory made", existsSync(planned.directory), false);
  check(
    "the app's entry is among the files",
    planned.files.includes("src/app.ts"),
    planned.files,
  );

  step("the default app: @bunnery/common with @bunnery/security");
  const app = await scaffold({ directory: join(root, "shop") });
  checkEqual("written", app.written, true);
  checkEqual("the base", app.base, "common");
  checkEqual("the core", app.core, ["security"]);
  checkEqual(
    "every bunnery package at this release",
    Object.entries(app.dependencies)
      .filter(([name]) => name.startsWith("@bunnery/"))
      .every(([, range]) => range === `^${own.version}`),
    true,
  );
  check(
    "security is a dependency",
    "@bunnery/security" in app.dependencies,
    app.dependencies,
  );
  checkEqual(
    "the typed client's map is the one for this app",
    app.clientMap,
    "shipped",
  );
  check(
    ".gitignore under its real name",
    existsSync(join(app.directory, ".gitignore")),
  );
  check("AGENTS.md by default", existsSync(join(app.directory, "AGENTS.md")));
  check("no .env by default", !existsSync(join(app.directory, ".env")));
  const example = readFileSync(join(app.directory, ".env.example"), "utf8");
  check(
    ".env.example gives no key a value",
    example.split("\n").every((line) => !/^[A-Z][A-Z0-9_]*=./.test(line)),
  );
  show("next steps", app.nextSteps);

  step("the options: no AGENTS.md, a .env, without security");
  const lean = await scaffold({
    directory: join(root, "lean"),
    agentRules: false,
    env: true,
    without: ["security"],
  });
  check("no AGENTS.md", !existsSync(join(lean.directory, "AGENTS.md")));
  const local = readFileSync(join(lean.directory, ".env"), "utf8");
  checkEqual(
    ".env has the same keys as .env.example",
    keysOf(local),
    keysOf(readFileSync(join(lean.directory, ".env.example"), "utf8")),
  );
  check(".env has the defaults filled in", /^PORT=3000$/m.test(local), local);
  checkEqual("no security part", lean.core, []);
  check(
    "no security file",
    !existsSync(join(lean.directory, "src/security.ts")),
  );
  check(
    "no security dependency",
    !("@bunnery/security" in lean.dependencies),
    lean.dependencies,
  );

  step("the package name comes from the directory, made valid");
  const renamed = await scaffold({
    directory: join(root, "My Shop!"),
    dryRun: true,
  });
  checkEqual("the name", renamed.name, "my-shop");
  checkEqual("what it was made from", renamed.renamedFrom, "My Shop!");

  step("a directory with files: refused, then written with force");
  const full = join(root, "full");
  mkdirSync(full);
  writeFileSync(join(full, "notes.txt"), "mine");
  checkEqual(
    "refused",
    await codeOf(() => scaffold({ directory: full })),
    "not-empty",
  );
  checkEqual("left as it was", readdirSync(full), ["notes.txt"]);
  await scaffold({ directory: full, force: true });
  check("with force, the app is written", existsSync(join(full, "src/app.ts")));
  checkEqual(
    "and the other files stay",
    readFileSync(join(full, "notes.txt"), "utf8"),
    "mine",
  );

  step("every refusal, before anything is written");
  // A name read from a user, as a command line or a form gives it: keep
  // what the guard knows. From TypeScript, a name that is not a package does
  // not compile; from JavaScript, scaffold() refuses it.
  checkEqual(
    "the guard keeps the packages it knows",
    ["jobs", "queue"].filter(isModuleName),
    ["jobs"],
  );
  const fromJavaScript = Bun.spawnSync(
    [
      process.execPath,
      "-e",
      `import { scaffold } from "@bunnery/create";
scaffold({ directory: ${JSON.stringify(join(root, "a"))}, modules: ["queue"] })
  .then(() => console.log("none"), (error) => console.log(error.code));`,
    ],
    { cwd: import.meta.dir, stdout: "pipe", stderr: "pipe" },
  );
  checkEqual(
    "an unknown package, from JavaScript",
    fromJavaScript.stdout.toString().trim(),
    "unknown-name",
  );
  checkEqual(
    "ui without security and without jobs: nothing to show",
    await codeOf(() =>
      scaffold({
        directory: join(root, "b"),
        modules: ["ui"],
        without: ["security"],
      }),
    ),
    "refused-set",
  );
  checkEqual(
    "a path that climbs out with ..",
    await codeOf(() => scaffold({ directory: "../escape", cwd: root })),
    "bad-directory",
  );
  const file = join(root, "a-file");
  writeFileSync(file, "x");
  checkEqual(
    "a file in the directory's place",
    await codeOf(() => scaffold({ directory: file })),
    "bad-directory",
  );
  checkEqual(
    "nothing of the refused apps was written",
    ["a", "b"].map((name) => existsSync(join(root, name))),
    [false, false],
  );

  step("each package and base: made, or refused as not in this version yet");
  // A dry run of each is how a script finds out what this version can make.
  for (const name of MODULE_NAMES) {
    const code = await codeOf(() =>
      scaffold({
        directory: join(root, `m-${name}`),
        modules: [name],
        dryRun: true,
      }),
    );
    check(
      `--with ${name}: ${code === "none" ? "made" : code}`,
      code === "none" || code === "not-available",
      code,
    );
  }
  for (const base of BASE_NAMES) {
    const code = await codeOf(() =>
      scaffold({ directory: join(root, `b-${base}`), base, dryRun: true }),
    );
    check(
      `--base ${base}: ${code === "none" ? "made" : code}`,
      code === "none" || code === "not-available",
      code,
    );
  }

  step("negative control: an accepted set is not refused");
  checkEqual(
    "the default app",
    await codeOf(() => scaffold({ directory: join(root, "c"), dryRun: true })),
    "none",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}

summary();
