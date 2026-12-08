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

/**
 * Asks the live site four things: a page answers 200, a moved page answers a
 * real 301 to where it went (on GitHub Pages, the page that sends the reader
 * on), a missing address answers 404 with the site's page, and an address
 * without its last `/` is sent to the one with it.
 */
export async function liveChecks(options: LiveOptions): Promise<Check[]> {
  const ask = (path: string) =>
    fetch(new URL(path, options.url), { redirect: "manual" });
  const checks: Check[] = [];
  const check = (what: string, ok: boolean, why: string) =>
    checks.push(ok ? { what, ok } : { what, ok, why });

  const page = await ask(options.page);
  check(`${options.page} answers 200`, page.status === 200, `${page.status}`);

  if (options.moved !== undefined) {
    const [from, to] = options.moved;
    const answer = await ask(from);
    if (options.target === "github") {
      const body = await answer.text();
      check(
        `${from} sends the reader to ${to}`,
        answer.status === 200 && body.includes(`url=${to}"`),
        `${answer.status}, without a refresh to ${to}`,
      );
    } else
      check(
        `${from} answers 301 to ${to}`,
        answer.status === 301 &&
          new URL(answer.headers.get("location") ?? "", options.url)
            .pathname === to,
        `${answer.status} ${answer.headers.get("location") ?? ""}`,
      );
  }

  const missing = `/no-such-page-${crypto.randomUUID().slice(0, 8)}/`;
  const lost = await ask(missing);
  const body = await lost.text();
  check(
    `${missing} answers 404 with the site's page`,
    lost.status === 404 && body.includes("<!doctype html>"),
    `${lost.status}`,
  );

  const bare = options.page.replace(/\/$/, "");
  const slash = await ask(bare);
  check(
    `${bare} goes to ${options.page}`,
    [301, 307, 308].includes(slash.status) &&
      new URL(slash.headers.get("location") ?? "", options.url).pathname ===
        options.page,
    `${slash.status} ${slash.headers.get("location") ?? ""}`,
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
}

if (import.meta.main) await main();
