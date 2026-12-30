/**
 * The run check (docs/plans/docs-site/ §6): follows a page as a reader would,
 * in a fresh folder, and compares what each command prints with the page's
 * "You should see" block after it.
 *
 * How a page reads, in order:
 *
 * - A block titled `Terminal` (or an untitled `sh`, `bash` or `shell` block)
 *   holds commands, run one line at a time in the reader's current folder. A
 *   line `cd <folder>` moves it. Blank lines and `#` comments are skipped.
 * - A block titled `You should see` right after a commands block (prose
 *   between is fine) is what the block's commands print, stdout and stderr
 *   together, compared line by line without trailing spaces or colours. A
 *   command that is still running once it has printed that, such as a server,
 *   is left running for the rest of the page.
 * - Any other block with a `title` is a file the reader creates: it is
 *   written, as the page shows it, into the current folder under its title.
 * - A command with no "You should see" must finish, with status 0.
 * - A command or result with `from="site/content/<page>.mdx"` is shown again
 *   from that page, and run there, not here.
 * - A `Terminal` block or a `You should see` block with `needs="<what>"`
 *   needs an outside service, such as a Google account, and is not run: it
 *   is counted as skipped, and named, for the page. Its files are still
 *   checked by the snippet check, and the build wants a "You will need" line
 *   on the page.
 * - In `<Tabs>`, a reader follows one tab. The page is run once per tab
 *   position: the first tab of every group, then the second, and so on (a
 *   group with fewer tabs uses its first).
 *
 * Ports 3000 to 3010 (more apps, which a page starts beside the first) and
 * 4000 (a second server, such as a control plane beside the app), wherever
 * they appear in a file, a command or a result, each become a free port of
 * its own, so that runs side by side do not fight over them. A server a page
 * starts runs until the page ends, so each one a page starts takes another of
 * these ports.
 *
 * Packages come from {@link startRegistry}: the checkout's own, packed. Each
 * run has its own home folder, so neither the machine's `~/.npmrc` and
 * `bunfig.toml` nor its install cache reach it. Everything a run makes is
 * removed when it ends.
 */
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
} from "node:fs/promises";
import { isAbsolute, join, normalize, relative, resolve } from "node:path";
import process from "node:process";
import { codeBlocks } from "../../scripts/docsCheck";
import { startRegistry } from "../../scripts/lib/registry";

/** The repository's root. */
export const REPO = join(import.meta.dir, "../..");

/** The title of a block that shows what the reader should see. */
export const RESULT = "You should see";

/** The title of a block of commands. */
export const TERMINAL = "Terminal";

/** The attribute that marks a block as needing an outside service: `needs="a Google OAuth client"`. */
export const NEEDS = /(?:^|\s)needs="([^"]*)"/;

/** Ports a page may name, each swapped for a free one in every run. */
export const PORTS = [
  3000, 3001, 3002, 3003, 3004, 3005, 3006, 3007, 3008, 3009, 3010, 4000,
];

/** One thing a reader does: create a file, run commands, or look at the result. */
export interface Step {
  /** What it is. */
  kind: "file" | "commands" | "result";
  /** Its block's line in the page. */
  line: number;
  /** For a file, its name: the block's title. */
  name?: string;
  /** The block's text. */
  text: string;
  /** Inside `<Tabs>`: which group, from 0, and which tab of it. */
  tab?: { group: number; index: number; title: string };
}

/** A page as steps, and what is wrong with how it is written. */
export interface Steps {
  /** In page order. */
  steps: Step[];
  /** The blocks marked `needs="<what>"`, which are not run: each one's line and what it needs. */
  skipped: { line: number; needs: string }[];
  /** One line per problem, as `file:line: what`. */
  problems: string[];
}

/** Whether a block holds commands. */
const isCommands = (lang: string, title?: string) =>
  title === TERMINAL ||
  (title === undefined && ["sh", "bash", "shell"].includes(lang));

/** Reads a page's steps. `file` names it in messages. */
export function readSteps(file: string, text: string): Steps {
  const blocks = codeBlocks(file, text);
  const problems: string[] = [];
  // The lines inside fences, where a `<Tab>` is code, not a tab.
  const fenced = new Set<number>();
  for (const block of blocks) {
    const length = block.code === "" ? 0 : block.code.split("\n").length;
    for (let line = block.line; line <= block.line + length + 1; line++)
      fenced.add(line);
  }
  // The tab each line is in.
  const tabs = new Map<number, Step["tab"]>();
  let group = -1;
  let current: Step["tab"];
  text.split("\n").forEach((content, index) => {
    const line = index + 1;
    if (fenced.has(line)) {
      tabs.set(line, current);
      return;
    }
    const trimmed = content.trim();
    if (trimmed === "<Tabs>") {
      group++;
      current = undefined;
      tabs.set(line, undefined);
      return;
    }
    const open = /^<Tab title="([^"]*)">$/.exec(trimmed);
    if (open) {
      const index = current ? current.index + 1 : 0;
      current = { group, index, title: open[1] };
    } else if (trimmed === "</Tabs>") current = undefined;
    tabs.set(line, current);
  });
  // `</Tab>` ends a tab, but the next `<Tab>` numbers from it.
  const steps: Step[] = [];
  const skipped: Steps["skipped"] = [];
  for (const block of blocks) {
    const at = `${file}:${block.line}`;
    const tab = tabs.get(block.line);
    // Shown again from another page, which runs it (src/snippets.ts checks that it does).
    if (block.from?.startsWith("site/content/")) continue;
    // Needs an outside service: shown, not run.
    const needs = NEEDS.exec(block.meta)?.[1];
    if (needs !== undefined) {
      if (block.title !== RESULT && !isCommands(block.lang, block.title))
        problems.push(
          `${at}: needs= is for a ${TERMINAL} block and its "${RESULT}", not a file`,
        );
      else if (!needs.trim())
        problems.push(`${at}: needs= must say what the block needs`);
      else skipped.push({ line: block.line, needs });
      continue;
    }
    const where = tab ? { tab } : {};
    if (block.title === RESULT) {
      const before = steps.at(-1);
      if (before?.kind !== "commands" || before.tab !== tab)
        problems.push(`${at}: "${RESULT}" follows no Terminal block`);
      else
        steps.push({
          kind: "result",
          line: block.line,
          text: block.code,
          ...where,
        });
    } else if (isCommands(block.lang, block.title))
      steps.push({
        kind: "commands",
        line: block.line,
        text: block.code,
        ...where,
      });
    else if (block.title !== undefined) {
      const name = normalize(block.title);
      if (isAbsolute(name) || name.startsWith(".."))
        problems.push(
          `${at}: the file "${block.title}" is outside the reader's folder`,
        );
      else
        steps.push({
          kind: "file",
          line: block.line,
          name,
          text: block.code,
          ...where,
        });
    }
  }
  return { steps, problems, skipped };
}

/** The ways through a page: one per tab position, each a reader's path. */
export function paths(steps: readonly Step[]): Step[][] {
  const sizes = new Map<number, number>();
  for (const { tab } of steps)
    if (tab)
      sizes.set(tab.group, Math.max(sizes.get(tab.group) ?? 0, tab.index + 1));
  const count = Math.max(1, ...sizes.values());
  return Array.from({ length: count }, (_, position) =>
    steps.filter(
      ({ tab }) =>
        !tab || tab.index === (position < sizes.get(tab.group)! ? position : 0),
    ),
  );
}

/** Text as a terminal shows it: no colours, no `\r`, no trailing spaces or blank lines. */
export function plain(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex -- the escape that starts a colour
      .replace(/\u001B\[[\d;?]*[a-z]/gi, "")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n")
      .trimEnd()
  );
}

/**
 * Bun's own warning that its install cache looks slow, which it prints from a
 * reader's program on a loaded machine and which is not the page's. Matched
 * whole, once colours are gone, so nothing else a program prints is dropped.
 */
const BUN_SLOW_FILESYSTEM =
  /^warn: Slow filesystem detected\. If \S.* is a network drive, consider setting \$BUN_INSTALL_CACHE_DIR to a local folder\.$/;

/** A command's output as it is compared: {@link plain}, without Bun's slow-cache warning. */
export function output(text: string): string {
  return plain(text)
    .split("\n")
    .filter((line) => !BUN_SLOW_FILESYSTEM.test(line))
    .join("\n");
}

/** Resolves to `undefined` after `ms`. */
const after = (ms: number) =>
  new Promise<undefined>((done) => setTimeout(done, Math.max(0, ms)));

/** How long a page's processes have to go once its commands are stopped. */
const LEFT_RUNNING_MS = 3_000;

/** A process found running in a page's folder. */
export interface LeftRunning {
  /** Its process id. */
  pid: number;
  /** Its command line, as `/proc` gives it. */
  command: string;
}

/**
 * The processes whose working folder is `dir` or inside it, other than this
 * one: what a page's commands left running. Read from `/proc`, so empty
 * where there is none; a process this user cannot read is passed over.
 */
export async function runningIn(dir: string): Promise<LeftRunning[]> {
  let root: string;
  let entries: string[];
  try {
    root = await realpath(dir);
    entries = await readdir("/proc");
  } catch {
    return [];
  }
  const found: LeftRunning[] = [];
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    if (pid === process.pid) continue;
    try {
      const cwd = (await readlink(`/proc/${entry}/cwd`)).replace(
        / \(deleted\)$/,
        "",
      );
      if (cwd !== root && !cwd.startsWith(`${root}/`)) continue;
      const command = (await readFile(`/proc/${entry}/cmdline`, "utf8"))
        .split("\0")
        .join(" ")
        .trim();
      found.push({ pid, command });
    } catch {
      // Gone meanwhile, or not ours to read.
    }
  }
  return found;
}

/**
 * What is still running in `dir` once `ms` have passed, or sooner once
 * nothing is: a process that ends with its parent takes a moment to go.
 */
async function leftIn(dir: string, ms: number): Promise<LeftRunning[]> {
  const by = Date.now() + ms;
  let left = await runningIn(dir);
  while (left.length > 0 && Date.now() < by) {
    await after(100);
    left = await runningIn(dir);
  }
  return left;
}

/** A port nothing is listening on. */
async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = probe;
  await probe.stop(true);
  return port!;
}

/** How long a run waits. */
export interface Timeouts {
  /** For a command with no "You should see" to finish, such as an install. Default 5 minutes. */
  command: number;
  /** For a command to print its "You should see". Default 30 s. */
  result: number;
  /** After the result is printed, for more output that would spoil it. Default 500 ms. */
  settle: number;
}

/** What {@link runPath} needs. */
export interface RunOptions {
  /** An empty folder for the run, removed by the caller. */
  dir: string;
  /** The npm registry the reader's installs use. */
  registry: string;
  /** How long to wait. */
  timeouts?: Partial<Timeouts>;
}

/** What one run found. */
export interface RunResult {
  /** One line per command checked or failed, `ok    …` or `FAIL  …` with what differed. */
  lines: string[];
  /** How many "You should see" blocks were checked. */
  checked: number;
  /** How many steps failed. The run stops at the first. */
  failed: number;
}

/** The environment of a fresh terminal on a machine with nothing set up. */
export function readerEnv(
  home: string,
  registry: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (
      value !== undefined &&
      !/^(?:AGENT|CLAUDECODE|REPL_ID|NODE_ENV|BUN_ENV|FORCE_COLOR|NPM_.*|BUN_CONFIG_.*|BUN_INSTALL.*)$/i.test(
        key,
      )
    )
      env[key] = value;
  return {
    ...env,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    BUN_INSTALL_CACHE_DIR: join(home, ".bun/install/cache"),
    BUN_CONFIG_REGISTRY: registry,
    NO_COLOR: "1",
  };
}

/**
 * A line the shell can run with `exec`, so that the program itself is the
 * process. One that starts with a variable (`V1=off bun try.ts`) is one too:
 * {@link execLine} puts the setting before `exec`, where `sh` reads it as a
 * setting rather than the program's name.
 */
const SIMPLE = /^[\w@%+=:,./^~-]+(?:\s+[\w@%+=:,./^~-]+)*$/;

/** One `NAME=value` setting, as a command's leading word. */
const SETTING = /^[a-z_]\w*=\S*$/i;

/**
 * `line` run by `exec`, so that a stop reaches the reader's process and not a
 * shell around it. A command's leading settings go before `exec`
 * (`PORT=3000 exec bun run dev`): after it, `sh` would look for a program
 * named `PORT=3000`.
 */
export function execLine(line: string): string {
  const words = line.split(/\s+/);
  const settings = [];
  while (words.length > 1 && SETTING.test(words[0]))
    settings.push(words.shift()!);
  return [...settings, "exec", ...words].join(" ");
}

/** Stops a process, and waits for it. */
async function stop(child: Bun.Subprocess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
  await child.exited;
  clearTimeout(timer);
}

/** Indents text for a report. */
const indent = (text: string) =>
  text === "" ? "    (nothing)" : text.replace(/^/gm, "    ");

/**
 * Reads a running command's output until it equals `want`, until it cannot
 * (a line differs, or the command ends), or until the time is up. The output
 * is compared with its ports swapped as the page's are (`swap`), so a program
 * that prints a port the page names as text, not the one it listens on,
 * matches the page too.
 */
async function watch(
  child: Bun.Subprocess<"ignore", "pipe", "ignore">,
  want: string,
  before: string,
  time: Timeouts,
  swap: (text: string) => string,
): Promise<{ ok: boolean; text: string; why: string }> {
  const seen = (text: string) => swap(output(text));
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let text = before;
  const deadline = Date.now() + time.result;
  let pending = reader.read();
  const take = async (ms: number) => {
    const part = await Promise.race([pending, after(ms)]);
    if (part === undefined) return "waiting" as const;
    if (part.done) return "ended" as const;
    text += decoder.decode(part.value, { stream: true });
    pending = reader.read();
    return "read" as const;
  };
  for (;;) {
    const got = await take(deadline - Date.now());
    if (got === "waiting")
      return {
        ok: false,
        text,
        why: `printed no more in ${time.result / 1000} s`,
      };
    if (got === "ended") {
      await child.exited;
      return seen(text) === want
        ? { ok: true, text, why: "" }
        : {
            ok: false,
            text,
            why: `it ended with status ${child.exitCode}, printing something else`,
          };
    }
    const now = seen(text);
    if (now === want) {
      // Printed it: anything more, before the command ends or settles, spoils it.
      for (;;) {
        const more = await take(time.settle);
        if (more === "waiting") {
          if (seen(text) !== want)
            return {
              ok: false,
              text,
              why: "it printed more than the page says",
            };
          // Still running, such as a server: keep its pipe empty.
          void (async () => {
            while (!(await pending).done) pending = reader.read();
          })().catch(() => {});
          return { ok: true, text, why: "" };
        }
        if (more === "ended") {
          await child.exited;
          return seen(text) === want
            ? { ok: true, text, why: "" }
            : { ok: false, text, why: "it printed more than the page says" };
        }
        // A line still being written is judged once it ends, or settles:
        // what it is cannot be known from its start.
        const open = !text.endsWith("\n");
        const done = text.slice(0, text.lastIndexOf("\n") + 1);
        if (seen(text) !== want && !(open && seen(done) === want))
          return { ok: false, text, why: "it printed more than the page says" };
      }
    }
    // Every finished line must start what the page says.
    const finished = seen(text.slice(0, text.lastIndexOf("\n") + 1));
    if (finished !== "" && !`${want}\n`.startsWith(`${finished}\n`))
      return { ok: false, text, why: "a line differs" };
  }
}

/** Follows one path through a page, in `options.dir`. */
export async function runPath(
  steps: readonly Step[],
  options: RunOptions,
): Promise<RunResult> {
  const time: Timeouts = {
    command: 300_000,
    result: 30_000,
    settle: 500,
    ...options.timeouts,
  };
  const home = join(options.dir, "home");
  const start = join(options.dir, "reader");
  await mkdir(join(home, ".config"), { recursive: true });
  await mkdir(start, { recursive: true });
  const env = readerEnv(home, options.registry);
  const ports = new Map<number, number>();
  const taken = new Set<number>();
  for (const port of PORTS) {
    let free = await freePort();
    while (taken.has(free)) free = await freePort();
    taken.add(free);
    ports.set(port, free);
  }
  const swap = (text: string) =>
    text.replace(/\b\d{4,5}\b/g, (found) =>
      String(ports.get(Number(found)) ?? found),
    );
  const result: RunResult = { lines: [], checked: 0, failed: 0 };
  const running: Bun.Subprocess[] = [];
  const fail = (line: string) => {
    result.failed++;
    result.lines.push(`FAIL  ${line}`);
  };
  let cwd = start;
  try {
    for (const [index, step] of steps.entries()) {
      if (step.kind === "result") continue;
      if (step.kind === "file") {
        await Bun.write(join(cwd, step.name!), `${swap(step.text)}\n`);
        continue;
      }
      const next = steps[index + 1];
      const want = next?.kind === "result" ? plain(swap(next.text)) : undefined;
      const commands = step.text
        .replace(/\\\n/g, " ")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("#"));
      let printed = "";
      for (const [at, command] of commands.entries()) {
        const label = `${command}  (line ${step.line})`;
        const moved = /^cd\s+(\S+)$/.exec(command);
        if (moved) {
          const to = resolve(cwd, moved[1]);
          if (relative(options.dir, to).startsWith("..")) {
            fail(`${label}: leaves the reader's folder`);
            return result;
          }
          cwd = to;
          continue;
        }
        const line = swap(command);
        const child = Bun.spawn(
          [
            "sh",
            "-c",
            SIMPLE.test(line) ? `${execLine(line)} 2>&1` : `{ ${line}\n} 2>&1`,
          ],
          { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "ignore" },
        );
        running.push(child);
        if (want === undefined || at < commands.length - 1) {
          const printedBy = new Response(child.stdout).text();
          const code = await Promise.race([child.exited, after(time.command)]);
          if (code === undefined) {
            fail(
              `${label}: still running after ${time.command / 1000} s. A command that keeps running needs a "${RESULT}" block`,
            );
            return result;
          }
          const text = output(await printedBy);
          if (code !== 0) {
            fail(`${label}: exited with ${code}\n${indent(text)}`);
            return result;
          }
          printed += text === "" ? "" : `${text}\n`;
          continue;
        }
        result.checked++;
        const got = await watch(child, want, printed, time, swap);
        if (got.ok) result.lines.push(`ok    ${label}`);
        else {
          fail(
            `${label}: ${got.why}\n  the page says:\n${indent(want)}\n  it printed:\n${indent(plain(got.text))}`,
          );
          return result;
        }
      }
    }
    return result;
  } finally {
    await Promise.all(running.map(stop));
    // Nothing a page starts may outlive it: a process its commands started,
    // or one those started, still running in its folder once they are
    // stopped is a failure, and is killed.
    const left = await leftIn(options.dir, LEFT_RUNNING_MS);
    if (left.length > 0) {
      fail(
        `left running in the page's folder after its commands were stopped:\n${left.map(({ pid, command }) => `    pid ${pid}: ${command}`).join("\n")}`,
      );
      for (const { pid } of left) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Already gone.
        }
      }
    }
  }
}

/** What {@link checkPages} reads. Each has the site's own as its default. */
export interface PagesOptions {
  /** The folder of pages. */
  content?: string;
  /** Only pages whose address starts with one of these (`security`, `security/quick-start`). */
  only?: string[];
  /** The checkout whose packages are installed. */
  repo?: string;
  /** Where runs are made, each in a folder of its own, removed after. */
  root?: string;
  /** How many runs at once. Default 4. */
  jobs?: number;
  /** How long to wait. */
  timeouts?: Partial<Timeouts>;
  /** Where each finished page's report goes. Default the console. */
  log?: (text: string) => void;
}

/** One page's outcome. */
export interface PageResult {
  /** Its address in the content folder, `security/quick-start`. */
  page: string;
  /** Problems with how it is written, and failed runs. */
  failed: number;
  /** How many "You should see" blocks were checked, over all its paths. */
  checked: number;
  /** How many blocks were not run, because they need an outside service. */
  skipped: number;
  /** How long its runs took, in milliseconds. */
  ms: number;
}

/** Where runs go by default: beside the checkout, under `_scratch/`. */
export const defaultRoot = (repo: string) =>
  resolve(repo, "../_scratch/bunnery/docs-pages");

/** Runs every page of `content`: the reader's path through each. */
export async function checkPages(
  options: PagesOptions = {},
): Promise<PageResult[]> {
  const repo = options.repo ?? REPO;
  const content = options.content ?? join(repo, "site/content");
  const root = options.root ?? defaultRoot(repo);
  const log =
    options.log ?? ((text: string) => process.stdout.write(`${text}\n`));
  await mkdir(root, { recursive: true });
  const names = (await Array.fromAsync(new Bun.Glob("**/*.mdx").scan(content)))
    .map((name) => name.replace(/\.mdx$/, ""))
    .filter(
      (page) =>
        !options.only?.length ||
        options.only.some(
          (want) => page === want || page.startsWith(`${want}/`),
        ),
    )
    .sort();
  const tarballs = await mkdtemp(join(root, "registry-"));
  const registry = await startRegistry({ repo, dir: tarballs });
  const results: PageResult[] = [];
  try {
    const runPage = async (page: string): Promise<PageResult> => {
      const began = performance.now();
      const file = relative(repo, join(content, `${page}.mdx`));
      const { steps, problems, skipped } = readSteps(
        file,
        await Bun.file(join(content, `${page}.mdx`)).text(),
      );
      const lines = problems.map((problem) => `FAIL  ${problem}`);
      let failed = problems.length;
      let checked = 0;
      const ways = paths(steps).filter((way) =>
        way.some(({ kind }) => kind === "commands"),
      );
      for (const [index, way] of ways.entries()) {
        const tabs = [
          ...new Set(way.flatMap(({ tab }) => (tab ? [tab.title] : []))),
        ];
        if (tabs.length > 0) lines.push(`  with ${tabs.join(", ")}:`);
        const dir = await mkdtemp(
          join(root, `${page.replaceAll("/", "-")}-${index + 1}-`),
        );
        try {
          const run = await runPath(way, {
            dir,
            registry: registry.url,
            timeouts: options.timeouts,
          });
          lines.push(...run.lines);
          failed += run.failed;
          checked += run.checked;
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }
      const ms = Math.round(performance.now() - began);
      const needs = [...new Set(skipped.map((one) => one.needs))];
      const summary = `${
        ways.length === 0
          ? "nothing to run: no command on the page"
          : `${checked} checked in ${(ms / 1000).toFixed(1)} s${ways.length > 1 ? `, ${ways.length} paths` : ""}`
      }${skipped.length > 0 ? `; skipped: ${skipped.length} ${skipped.length === 1 ? "block needs" : "blocks need"} ${needs.join(", ")}` : ""}`;
      log(
        `${failed > 0 ? "FAIL" : "ok  "}  ${page}: ${summary}${lines.length > 0 ? `\n${lines.map((line) => line.replace(/^/gm, "  ")).join("\n")}` : ""}`,
      );
      return { page, failed, checked, skipped: skipped.length, ms };
    };
    const queue = [...names];
    const worker = async () => {
      for (let page = queue.shift(); page !== undefined; page = queue.shift())
        results.push(await runPage(page));
    };
    await Promise.all(
      Array.from({ length: Math.max(1, options.jobs ?? 4) }, worker),
    );
    if (registry.packed().length > 0)
      log(`\nInstalled from this checkout: ${registry.packed().join(", ")}`);
  } finally {
    await registry.stop();
    await rm(tarballs, { recursive: true, force: true });
  }
  return results.sort((a, b) => (a.page < b.page ? -1 : 1));
}
