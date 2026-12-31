/**
 * The command, run as a user runs it: each option and each exit code, with
 * a negative control beside each.
 *
 * ```bash
 * bun 02-cli/options.ts
 * ```
 *
 * - `bun create bunnery` runs the package's command with the arguments
 *   after its name. Here the command is run the same way, by `bun` with
 *   the arguments, in a fresh folder each time, with no terminal attached:
 *   so it asks nothing, as in CI or a coding agent's terminal.
 * - Every run passes `--no-install --no-git`, so nothing is fetched. The
 *   install and the typed client's generation after it are checked by the
 *   package's scaffold matrix.
 * - Exit codes: 0 done, 1 failed (a directory with files in it, a package
 *   this version cannot add yet, a failed install), 2 a wrong option or a
 *   refused set, 130 a cancelled question. Only a terminal is asked
 *   questions, so 130 is not shown here; the package's own tests cover it.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { MODULE_NAMES } from "@bunnery/create";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("bun create bunnery: options and exit codes");

/** The package's command, as `bun create` runs it. */
const COMMAND = fileURLToPath(
  import.meta.resolve("@bunnery/create/lib/cli.ts"),
);
const own = z
  .object({ version: z.string() })
  .parse(
    await Bun.file(
      new URL(import.meta.resolve("@bunnery/create/package.json")),
    ).json(),
  );
const root = mkdtempSync(join(tmpdir(), "create-cli-example-"));
let runs = 0;

/** What one run did. */
interface Run {
  code: number;
  out: string;
  cwd: string;
}

/** Runs the command with `args`, in a fresh folder or in `cwd`. */
async function create(args: string[], cwd?: string): Promise<Run> {
  const folder = cwd ?? join(root, `run-${runs++}`);
  mkdirSync(folder, { recursive: true });
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value !== undefined &&
      !["AGENT", "CLAUDECODE", "REPL_ID", "FORCE_COLOR"].includes(key)
    )
      env[key] = value;
  }
  const proc = Bun.spawn([process.execPath, COMMAND, ...args], {
    cwd: folder,
    env: { ...env, NO_COLOR: "1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, out: out + err, cwd: folder };
}

const quiet = ["--no-install", "--no-git"];

try {
  step("--version and --help");
  const version = await create(["--version"]);
  checkEqual(
    "--version exits 0 with the version",
    [version.code, version.out.trim()],
    [0, own.version],
  );
  const help = await create(["--help"]);
  checkEqual("--help exits 0", help.code, 0);
  for (const option of [
    "--base",
    "--with",
    "--without",
    "--env",
    "--no-agent-rules",
    "--force",
    "--dry-run",
    "--json",
  ]) {
    check(`--help lists ${option}`, help.out.includes(option));
  }

  step("a plain run: the defaults, said aloud");
  const plain = await create(["shop", ...quiet]);
  show("output", plain.out.trim());
  checkEqual("exits 0", plain.code, 0);
  check("the app is written", existsSync(join(plain.cwd, "shop/src/app.ts")));
  check(
    "it says the defaults it took",
    plain.out.includes("took the defaults: base common, packages none"),
    plain.out,
  );
  check(
    "and the command that asks nothing",
    plain.out.includes("bun create bunnery shop --no-install --no-git --yes"),
  );

  step("--yes: the same, without the notes");
  const yes = await create(["shop", "--yes", ...quiet]);
  checkEqual("exits 0", yes.code, 0);
  check("no defaults note", !yes.out.includes("took the defaults"), yes.out);

  step("a wrong option exits 2 and writes nothing");
  const wrong = await create(["shop", "--colour", ...quiet]);
  checkEqual("--colour exits 2", wrong.code, 2);
  check(
    "it says where to look",
    wrong.out.includes("Run `bun create bunnery --help`"),
    wrong.out,
  );
  checkEqual("nothing written", readdirSync(wrong.cwd), []);
  const short = await create(["shop", "-y"]);
  checkEqual("-y exits 2: long options only", short.code, 2);
  const notAPackage = await create(["shop", "--with", "queue", ...quiet]);
  checkEqual("an unknown package exits 2", notAPackage.code, 2);
  checkEqual(
    "negative control: a known option exits 0",
    (await create(["shop", "--yes", ...quiet])).code,
    0,
  );

  step("--no-interactive needs the directory");
  checkEqual(
    "without one: exit 2",
    (await create(["--no-interactive", ...quiet])).code,
    2,
  );
  checkEqual(
    "negative control: with one, exit 0",
    (await create(["shop", "--no-interactive", ...quiet])).code,
    0,
  );

  step("--dry-run lists the files, and writes nothing");
  const dry = await create(["shop", "--dry-run"]);
  checkEqual("exits 0", dry.code, 0);
  check("lists src/app.ts", dry.out.includes("  src/app.ts"), dry.out);
  checkEqual("nothing written", readdirSync(dry.cwd), []);
  check(
    "negative control: without it, the files are written",
    existsSync(join(plain.cwd, "shop/package.json")),
  );

  step("--json: one document, for the result and for a refusal");
  const json = await create(["shop", "--json", ...quiet]);
  const result = z
    .object({
      ok: z.boolean(),
      name: z.string(),
      core: z.array(z.string()),
      files: z.array(z.string()),
    })
    .parse(JSON.parse(json.out));
  checkEqual(
    "the result",
    [json.code, result.ok, result.name, result.core],
    [0, true, "shop", ["security"]],
  );
  const refusal = await create(["shop", "--json", "--base", "express"]);
  const refused = z
    .object({ ok: z.boolean(), error: z.object({ code: z.string() }) })
    .parse(JSON.parse(refusal.out));
  checkEqual(
    "the refusal",
    [refusal.code, refused.ok, refused.error.code],
    [2, false, "usage"],
  );

  step("--with <list> and one flag each choose the same app");
  /** A run's --json document, without the paths that differ between folders. */
  const document = async (args: string[]) => {
    const run = await create(["shop", "--json", "--dry-run", ...args]);
    const parsed = run.out.replace(/"directory":\s*"[^"]*",?/, "");
    return { code: run.code, parsed };
  };
  const listed = await document(["--with", "jobs,cache"]);
  checkEqual(
    "--with jobs,cache and --jobs --cache",
    await document(["--jobs", "--cache"]),
    listed,
  );
  checkEqual(
    "--with all and every flag",
    await document(["--with", "all"]),
    await document(MODULE_NAMES.map((name) => `--${name}`)),
  );
  // Until this version can add a package, it says so: exit 1, not a usage error.
  check(
    "exit 0 when made, 1 when not in this version yet",
    [0, 1].includes(listed.code),
    listed,
  );
  const other = await document(["--with", "cache"]);
  check(
    "negative control: a different set is a different document",
    !Bun.deepEquals(other, listed),
    other,
  );

  step("--force: a directory with files");
  const busy = join(root, "busy");
  mkdirSync(join(busy, "shop"), { recursive: true });
  writeFileSync(join(busy, "shop/notes.txt"), "mine");
  const refusedBusy = await create(["shop", "--yes", ...quiet], busy);
  checkEqual("refused without it: exit 1", refusedBusy.code, 1);
  check(
    "it says how",
    refusedBusy.out.includes("pass --force"),
    refusedBusy.out,
  );
  checkEqual("left as it was", readdirSync(join(busy, "shop")), ["notes.txt"]);
  const forced = await create(["shop", "--yes", "--force", ...quiet], busy);
  checkEqual("with it: exit 0", forced.code, 0);
  check("the other file stays", existsSync(join(busy, "shop/notes.txt")));

  step("--env, --no-agent-rules, --without security");
  const env = await create(["shop", "--yes", "--env", ...quiet]);
  check("--env writes a .env", existsSync(join(env.cwd, "shop/.env")));
  check(
    "negative control: no .env without it",
    !existsSync(join(yes.cwd, "shop/.env")),
  );
  const noRules = await create(["shop", "--yes", "--no-agent-rules", ...quiet]);
  check(
    "--no-agent-rules leaves AGENTS.md out",
    !existsSync(join(noRules.cwd, "shop/AGENTS.md")),
  );
  check(
    "negative control: AGENTS.md by default",
    existsSync(join(yes.cwd, "shop/AGENTS.md")),
  );
  const bare = await create([
    "shop",
    "--yes",
    "--without",
    "security",
    ...quiet,
  ]);
  check(
    "--without security leaves its file out",
    !existsSync(join(bare.cwd, "shop/src/security.ts")),
  );
  check(
    "negative control: it is there by default",
    existsSync(join(yes.cwd, "shop/src/security.ts")),
  );

  step("--ui --without security, with no jobs: refused, exit 2");
  const ui = await create([
    "shop",
    "--yes",
    "--ui",
    "--without",
    "security",
    ...quiet,
  ]);
  checkEqual("exit 2", ui.code, 2);
  check(
    "it names both ways out",
    ui.out.includes("--with jobs") &&
      ui.out.includes("drop --without security"),
    ui.out,
  );
  const kept = await create(["shop", "--yes", "--ui", "--dry-run"]);
  check(
    "negative control: keeping security, it is not refused as a set",
    kept.code !== 2,
    kept.out,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}

summary();
