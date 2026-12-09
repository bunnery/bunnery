/**
 * Puts the built site live, then checks it from outside.
 *   bun scripts/deploy.ts --to cloudflare            build, audit, `wrangler deploy`, check
 *   bun scripts/deploy.ts --to github                ... push `dist/` to the gh-pages branch
 *   bun scripts/deploy.ts --to server --target user@host:/srv/docs   ... rsync
 *   bun scripts/deploy.ts --to cloudflare --dry-run  everything but the upload and the checks
 *
 * The build is `bun run build --production`, which audits and writes nothing
 * when the audit finds a problem. `--dist <folder>` uploads a folder already
 * built that way instead. The live checks ask the site's own address
 * (`SITE.url`), or `--url` for a server somewhere else.
 *
 * Once the site's own address passes the checks, the pages just put live are
 * added to `published.json`, which the build reads: from then on a page that
 * disappears fails the build until `redirects.json` says where it went.
 * The agent skill's reference files list every live page from that file, so
 * a deploy that changed it also runs `bun scripts/build-skill.ts` from the
 * repository's root. Commit `site/published.json` and the skill's
 * `references/` together.
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { SITE } from "../src/sections";

const home = join(import.meta.dir, "..");

/** Where the site can go. */
export const TARGETS = ["cloudflare", "github", "server"] as const;
/** One of {@link TARGETS}. */
export type Target = (typeof TARGETS)[number];

/** The branch GitHub Pages serves. */
export const PAGES_BRANCH = "gh-pages";
/** The wrangler config, relative to `site/`. */
export const WRANGLER_CONFIG = "deploy/cloudflare/wrangler.jsonc";

/** One command of an upload, as it is run. */
export interface Step {
  /** The command and its arguments. */
  command: string[];
  /** Variables set for it, beside the inherited ones. */
  env?: Record<string, string>;
  /** Where it runs. Default `site/`. */
  cwd?: string;
}

/** What a deploy will do. */
export interface Plan {
  /** Where it goes. */
  target: Target;
  /** The folder uploaded. */
  dist: string;
  /** How many files it holds. */
  files: number;
  /** Files written into the folder for this host alone, before the upload. */
  extras: Record<string, string>;
  /** The upload, in order. */
  upload: Step[];
  /** The address the live checks ask. */
  url: string;
}

/** What {@link plan} needs beyond the target. */
export interface PlanOptions {
  /** The built folder. */
  dist: string;
  /** `user@host:/path`, for `server`. */
  target?: string;
  /** The git remote GitHub Pages serves from, for `github`. Default `origin`. */
  remote?: string;
  /** The address to check. Default the site's own. */
  url?: string;
}

/** Counts the files under a folder. */
export function countFiles(dir: string): number {
  return [...new Bun.Glob("**/*").scanSync({ cwd: dir, dot: true })].length;
}

/** The upload for one target, without running anything. */
export function plan(to: Target, options: PlanOptions): Plan {
  const dist = resolve(options.dist);
  const base = {
    target: to,
    dist,
    files: countFiles(dist),
    url: options.url ?? SITE.url,
  };
  if (to === "cloudflare")
    return {
      ...base,
      extras: {},
      upload: [
        {
          command: [
            join(home, "node_modules/.bin/wrangler"),
            "deploy",
            "--config",
            WRANGLER_CONFIG,
            // The folder planned, not the config's `site/dist`: without it
            // `--dist` was counted but `site/dist` uploaded.
            "--assets",
            dist,
          ],
          env: { WRANGLER_SEND_METRICS: "false" },
        },
      ],
    };
  if (to === "github") {
    const remote = options.remote ?? "origin";
    // A throwaway index, so the checkout's own is never touched.
    const index = { GIT_INDEX_FILE: join(dist, "..", ".deploy-index") };
    return {
      ...base,
      // GitHub Pages runs Jekyll, which drops files starting with `_`, unless
      // told not to; CNAME attaches the site's address.
      extras: { ".nojekyll": "", CNAME: `${new URL(base.url).host}\n` },
      upload: [
        {
          command: [
            "git",
            `--work-tree=${dist}`,
            "add",
            "--all",
            "--force",
            ".",
          ],
          env: index,
          cwd: dist,
        },
        { command: ["git", "write-tree"], env: index },
        {
          command: ["git", "commit-tree", "<tree>", "-m", "docs site"],
        },
        {
          command: [
            "git",
            "push",
            "--force",
            remote,
            `<commit>:refs/heads/${PAGES_BRANCH}`,
          ],
        },
      ],
    };
  }
  if (options.target === undefined)
    throw new Error(
      "--to server needs --target user@host:/path, where the files go",
    );
  return {
    ...base,
    extras: {},
    upload: [
      {
        command: [
          "rsync",
          "--archive",
          "--compress",
          "--delete",
          `${dist}/`,
          options.target,
        ],
      },
    ],
  };
}

/** A plan as a person reads it: the exact commands, one per line. */
export function describe(p: Plan): string {
  const quote = (word: string) =>
    /^[\w./:@=<>-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
  const lines = [
    `Deploy to ${p.target}: ${p.files} files from ${relative(process.cwd(), p.dist) || "."}`,
    ...Object.keys(p.extras).map((name) => `  write ${name} into it`),
    "  upload:",
    ...p.upload.map(
      ({ command, env }) =>
        `    ${Object.entries(env ?? {})
          .map(([key, value]) => `${key}=${quote(value)} `)
          .join("")}${command.map(quote).join(" ")}`,
    ),
    `  then check ${p.url}`,
  ];
  return lines.join("\n");
}

/** One live check's outcome. */
export interface Check {
  /** What was asked. */
  what: string;
  /** Whether the answer was right. */
  ok: boolean;
  /** What came back, when it was wrong. */
  why?: string;
}

/** What {@link liveChecks} asks about. */
export interface LiveOptions {
  /** The site's address. */
  url: string;
  /** A page that exists, such as `/start/`. */
  page: string;
  /** A moved page and where it went, when `redirects.json` has one. */
  moved?: [from: string, to: string];
  /** The host: GitHub Pages cannot answer a moved page with a real 301. */
  target: Target;
}

/** How long one live check waits for an answer. */
export const LIVE_TIMEOUT_MS = 15_000;

/** An answer the checks read: its status, `location` header and body. */
interface Answer {
  /** The HTTP status. */
  status: number;
  /** The `location` header, or `""`. */
  location: string;
  /** The body, read in full. */
  body: string;
}

/**
 * Why a request got no answer, by its code: `ENOTFOUND` (no DNS record),
 * `ECONNREFUSED`, a TLS code such as `CERT_HAS_EXPIRED`, or `TIMEOUT`.
 */
export function failureCode(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.name === "TimeoutError") return "TIMEOUT";
  const { code } = error as Error & { code?: unknown };
  return typeof code === "string" && code !== "" ? code : error.name;
}

/**
 * Asks the live site four things: a page answers 200, a moved page answers a
 * real 301 to where it went (on GitHub Pages, the page that sends the reader
 * on), a missing address answers 404 with the site's page, and an address
 * without its last `/` is sent to the one with it, for good (301 or 308; a
 * 307 is temporary). A request that gets no answer (no DNS record, a refused
 * connection, a TLS failure, no answer in {@link LIVE_TIMEOUT_MS}) is a failed
 * check naming the address and the error's code, never a thrown error.
 */
export async function liveChecks(options: LiveOptions): Promise<Check[]> {
  const checks: Check[] = [];
  const check = (what: string, ok: boolean, why: string) =>
    checks.push(ok ? { what, ok } : { what, ok, why });
  /** The answer to `path`, or `undefined` after recording `what` as failed. */
  const ask = async (
    what: string,
    path: string,
  ): Promise<Answer | undefined> => {
    const url = new URL(path, options.url);
    try {
      const response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
      });
      return {
        status: response.status,
        location: response.headers.get("location") ?? "",
        body: await response.text(),
      };
    } catch (error) {
      check(what, false, `no answer from ${url.href}: ${failureCode(error)}`);
      return undefined;
    }
  };
  const pathOf = (location: string) => new URL(location, options.url).pathname;

  const pageCheck = `${options.page} answers 200`;
  const page = await ask(pageCheck, options.page);
  if (page) check(pageCheck, page.status === 200, `${page.status}`);

  if (options.moved !== undefined) {
    const [from, to] = options.moved;
    const what =
      options.target === "github"
        ? `${from} sends the reader to ${to}`
        : `${from} answers 301 to ${to}`;
    const answer = await ask(what, from);
    if (answer && options.target === "github")
      check(
        what,
        answer.status === 200 && answer.body.includes(`url=${to}"`),
        `${answer.status}, without a refresh to ${to}`,
      );
    else if (answer)
      check(
        what,
        answer.status === 301 && pathOf(answer.location) === to,
        `${answer.status} ${answer.location}`,
      );
  }

  const missing = `/no-such-page-${crypto.randomUUID().slice(0, 8)}/`;
  const missingCheck = `${missing} answers 404 with the site's page`;
  const lost = await ask(missingCheck, missing);
  if (lost)
    check(
      missingCheck,
      lost.status === 404 && lost.body.includes("<!doctype html>"),
      `${lost.status}`,
    );

  const bare = options.page.replace(/\/$/, "");
  const slashCheck = `${bare} goes to ${options.page} for good (301 or 308)`;
  const slash = await ask(slashCheck, bare);
  if (slash)
    check(
      slashCheck,
      [301, 308].includes(slash.status) &&
        pathOf(slash.location) === options.page,
      `${slash.status} ${slash.location}`,
    );
  return checks;
}

/** Runs one command, and stops the deploy when it fails. */
async function run(step: Step, stdout: "inherit" | "pipe" = "inherit") {
  const child = Bun.spawn(step.command, {
    cwd: step.cwd ?? home,
    env: { ...process.env, ...step.env },
    stdout,
    stderr: "inherit",
  });
  const out = stdout === "pipe" ? await new Response(child.stdout).text() : "";
  if ((await child.exited) !== 0)
    throw new Error(`${step.command.join(" ")} failed`);
  return out.trim();
}

/**
 * Runs wrangler's own dry run: it reads the config and the folder and stops
 * before signing in or uploading. Run with no Cloudflare credentials and an
 * empty config folder, so it cannot use a login it finds.
 */
async function wranglerDryRun(p: Plan) {
  const empty = await mkdtemp(join(tmpdir(), "wrangler-dry-"));
  try {
    const step = p.upload[0];
    const env: Record<string, string | undefined> = {
      ...process.env,
      ...step.env,
      XDG_CONFIG_HOME: empty,
    };
    delete env.CLOUDFLARE_API_TOKEN;
    delete env.CLOUDFLARE_API_KEY;
    const child = Bun.spawn([...step.command, "--dry-run"], {
      cwd: home,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if ((await child.exited) !== 0)
      throw new Error(`wrangler deploy --dry-run failed:\n${out}${err}`);
    return out
      .split("\n")
      .filter((line) => /assets directory|--dry-run/.test(line))
      .join("\n");
  } finally {
    await rm(empty, { recursive: true, force: true });
  }
}

/** The pages a built site's `sitemap.xml` lists, as addresses such as `/start/`. */
export function sitemapPages(sitemap: string): string[] {
  return [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    ([, loc]) => new URL(loc).pathname,
  );
}

/**
 * `published.json` after a deploy: every address live before, and every page
 * just put live, once each and sorted. An address is never dropped, since a
 * search engine or a bookmark may still hold it.
 */
export function publishedAfter(before: string[], live: string[]): string[] {
  return [...new Set([...before, ...live])].sort();
}

/** What the skill's reference files are made by, run from the repository's root. */
export const SKILL_BUILD = ["bun", "scripts/build-skill.ts"];

/** What to commit after a deploy that changed `published.json`. */
export const COMMIT_TOGETHER =
  "commit site/published.json and plugins/bunnery/skills/bunnery/references together";

/** Where {@link recordPublished} reads and writes, and how it rebuilds the skill. */
export interface RecordOptions {
  /** The site's folder, which holds `published.json`. */
  home: string;
  /** The repository's root, where the skill is rebuilt. */
  repo: string;
  /** The deployed build, whose `sitemap.xml` lists the pages now live. */
  dist: string;
  /** Runs a command in a folder, and throws when it fails. Spawns it by default. */
  run?: (command: string[], cwd: string) => Promise<void>;
}

/**
 * After a deploy to the site's own address: adds the pages now live to
 * `published.json`, and, when that changed it, rebuilds the agent skill's
 * reference files, which list every live page from that file. Returns the
 * lines to print; empty when nothing changed.
 */
export async function recordPublished(
  options: RecordOptions,
): Promise<string[]> {
  const file = join(options.home, "published.json");
  const before = (await Bun.file(file).json()) as string[];
  const after = publishedAfter(
    before,
    sitemapPages(await Bun.file(join(options.dist, "sitemap.xml")).text()),
  );
  if (after.length === before.length) return [];
  await Bun.write(file, `${JSON.stringify(after, null, 2)}\n`);
  await (options.run ?? spawnIn)(SKILL_BUILD, options.repo);
  return [
    `published.json now lists ${after.length} live addresses (${after.length - before.length} new), and the skill's reference files list them too.`,
    COMMIT_TOGETHER,
  ];
}

async function spawnIn(command: string[], cwd: string) {
  await run({ command, cwd });
}

/** The GitHub upload, which needs each command's answer for the next. */
async function pushPages(p: Plan) {
  const [add, write, commit, push] = p.upload;
  try {
    await run(add);
    const tree = await run(write, "pipe");
    const made = await run(
      { command: commit.command.map((w) => (w === "<tree>" ? tree : w)) },
      "pipe",
    );
    await run({
      command: push.command.map((w) => w.replace("<commit>", made)),
    });
  } finally {
    await rm(add.env!.GIT_INDEX_FILE, { force: true });
  }
}

async function main() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      to: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      dist: { type: "string" },
      target: { type: "string" },
      remote: { type: "string" },
      url: { type: "string" },
    },
  });
  const to = values.to as Target | undefined;
  if (to === undefined || !TARGETS.includes(to)) {
    console.error(`Say where: --to ${TARGETS.join(", --to ")}`);
    process.exit(2);
  }
  if (to === "server" && values.target === undefined) {
    console.error(
      "--to server needs --target user@host:/path, where the files go",
    );
    process.exit(2);
  }
  let dist = values.dist;
  if (dist === undefined) {
    await run({ command: ["bun", "scripts/build.ts", "--production"] });
    dist = join(home, "dist");
  } else if (!existsSync(join(dist, "index.html"))) {
    console.error(`${dist} is not a built site: it has no index.html`);
    process.exit(2);
  }
  const p = plan(to, { ...values, dist });
  console.log(describe(p));
  const redirects = (await Bun.file(
    join(home, "redirects.json"),
  ).json()) as Record<string, string>;

  if (values["dry-run"]) {
    if (to === "cloudflare") console.log(await wranglerDryRun(p));
    console.log("Dry run: nothing was uploaded, and nothing was checked.");
    return;
  }

  for (const [name, text] of Object.entries(p.extras))
    await Bun.write(join(p.dist, name), text);
  if (to === "github") await pushPages(p);
  else await run(p.upload[0]);

  const checks = await liveChecks({
    url: p.url,
    page: "/start/",
    moved: Object.entries(redirects)[0],
    target: to,
  });
  for (const c of checks)
    console.log(
      `${c.ok ? "ok  " : "FAIL"}  ${c.what}${c.ok ? "" : `: ${c.why}`}`,
    );
  if (Object.keys(redirects).length === 0)
    console.log("      (no moved page to check: redirects.json is empty)");
  if (checks.some((c) => !c.ok)) process.exit(1);

  // Only the site's own address: a copy elsewhere was never public.
  if (p.url !== SITE.url) return;
  for (const line of await recordPublished({
    home,
    repo: join(home, ".."),
    dist: p.dist,
  }))
    console.log(line);
}

if (import.meta.main) await main();
