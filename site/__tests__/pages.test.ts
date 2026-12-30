/**
 * The run check: it follows a page as a reader would, and fails a page that
 * claims what its code does not print. These pages need no install, so no
 * test here reaches npm; `bun run pages` runs the real ones.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import type { RunResult, Timeouts } from "../src/pages";
import {
  defaultRoot,
  execLine,
  paths,
  plain,
  readerEnv,
  readSteps,
  REPO,
  runPath,
} from "../src/pages";
import { buildsDist, pack, startRegistry } from "../../scripts/lib/registry";

const root = Bun.env.DOCS_PAGES_DIR ?? defaultRoot(REPO);
await mkdir(root, { recursive: true });
const scratch = await mkdtemp(join(root, "pages-test-"));
afterAll(() => rm(scratch, { recursive: true, force: true }));

/** Nothing in these pages installs, so the registry is never asked. */
const NO_REGISTRY = "http://127.0.0.1:9/";

/** A fenced block. */
const fence = (head: string, body: string) => `\`\`\`${head}\n${body}\n\`\`\``;

/** Runs every path of a page in a fresh folder, as `bun run pages` does. */
async function run(
  page: string,
  timeouts?: Partial<Timeouts>,
): Promise<RunResult[]> {
  const { steps, problems } = readSteps("page.mdx", page);
  expect(problems).toEqual([]);
  const results: RunResult[] = [];
  for (const way of paths(steps)) {
    const dir = await mkdtemp(join(scratch, "run-"));
    try {
      results.push(
        await runPath(way, { dir, registry: NO_REGISTRY, timeouts }),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  return results;
}

const HELLO = [
  fence('ts title="hello.ts"', 'console.log("Hello,");\nconsole.log("world");'),
  "Run it:",
  fence('sh title="Terminal"', "bun hello.ts"),
  fence('text title="You should see"', "Hello,\nworld"),
].join("\n\n");

describe("a block that needs an outside service", () => {
  // The service's command fails here: nothing answers on port 9.
  const page = (mark: string) =>
    [
      HELLO,
      "**You will need** a key from a service.",
      fence(
        `sh title="Terminal"${mark}`,
        "bun -e 'await fetch(\"http://127.0.0.1:9/\")'",
      ),
      fence(`text title="You should see"${mark}`, "Signed in as ada"),
    ].join("\n\n");

  test("is skipped and counted, and the rest of the page still runs", async () => {
    const { steps, skipped, problems } = readSteps(
      "page.mdx",
      page(' needs="a key from a service"'),
    );
    expect(problems).toEqual([]);
    expect(skipped).toEqual([
      { line: 19, needs: "a key from a service" },
      { line: 23, needs: "a key from a service" },
    ]);
    expect(steps.map(({ kind }) => kind)).toEqual([
      "file",
      "commands",
      "result",
    ]);
    const [result] = await run(page(' needs="a key from a service"'));
    expect(result).toEqual({
      lines: ["ok    bun hello.ts  (line 8)"],
      checked: 1,
      failed: 0,
    });
  });

  test("unmarked, the same blocks run and fail", async () => {
    const [result] = await run(page(""));
    expect(result.failed).toBe(1);
    expect(result.checked).toBe(2);
  });

  test("needs= on a file, or with nothing in it, is refused", () => {
    const file = [
      fence('ts title="a.ts" needs="a key"', "export {};"),
      fence('sh title="Terminal" needs=""', "bun a.ts"),
    ].join("\n\n");
    expect(readSteps("page.mdx", file).problems).toEqual([
      'page.mdx:1: needs= is for a Terminal block and its "You should see", not a file',
      "page.mdx:5: needs= must say what the block needs",
    ]);
  });
});

describe("a page that tells the truth", () => {
  test("passes: its file is written, its command run, its output compared", async () => {
    const [result] = await run(HELLO);
    expect(result).toEqual({
      lines: ["ok    bun hello.ts  (line 8)"],
      checked: 1,
      failed: 0,
    });
  });

  test("a server keeps running for the next command, on a port of its own, and is stopped at the end", async () => {
    // Port 3000 is taken, here or by something else: the page's server must not need it.
    const blocker = (() => {
      try {
        return Bun.serve({ port: 3000, fetch: () => new Response("blocker") });
      } catch {
        return undefined;
      }
    })();
    const pidFile = join(scratch, "server.pid");
    const page = [
      fence(
        'ts title="server.ts"',
        [
          "const server = Bun.serve({",
          "  port: 3000,",
          '  fetch: () => new Response("Hi!"),',
          "});",
          `await Bun.write(${JSON.stringify(pidFile)}, String(process.pid));`,
          // eslint-disable-next-line no-template-curly-in-string -- a page's code, not a template
          "console.log(`Listening on ${server.url}`);",
        ].join("\n"),
      ),
      fence('sh title="Terminal"', "bun server.ts"),
      fence(
        'text title="You should see"',
        "Listening on http://localhost:3000/",
      ),
      fence(
        'ts title="ask.ts"',
        [
          'const answer = await fetch("http://localhost:3000/");',
          "console.log(await answer.text());",
          `console.log(Bun.env.HOME === ${JSON.stringify(Bun.env.HOME)} ? "machine home" : "own home");`,
        ].join("\n"),
      ),
      fence('sh title="Terminal"', "bun ask.ts"),
      fence('text title="You should see"', "Hi!\nown home"),
    ].join("\n\n");
    try {
      const [result] = await run(page);
      expect(result.lines).toEqual([
        "ok    bun server.ts  (line 10)",
        "ok    bun ask.ts  (line 24)",
      ]);
    } finally {
      await blocker?.stop(true);
    }
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  });

  test("a second server, on port 4000, gets a free port of its own too", async () => {
    // Port 4000 is taken: the page's second server must not need it.
    const blocker = (() => {
      try {
        return Bun.serve({ port: 4000, fetch: () => new Response("blocker") });
      } catch {
        return undefined;
      }
    })();
    const page = [
      fence(
        'ts title="control.ts"',
        [
          "const server = Bun.serve({",
          "  port: 4000,",
          '  fetch: () => new Response("control"),',
          "});",
          // eslint-disable-next-line no-template-curly-in-string -- a page's code, not a template
          "console.log(`Control on ${server.url}`);",
        ].join("\n"),
      ),
      fence('sh title="Terminal"', "bun control.ts"),
      fence('text title="You should see"', "Control on http://localhost:4000/"),
      fence(
        'ts title="ask.ts"',
        [
          'const answer = await fetch("http://localhost:4000/");',
          "console.log(await answer.text());",
        ].join("\n"),
      ),
      fence('sh title="Terminal"', "bun ask.ts"),
      fence('text title="You should see"', "control"),
    ].join("\n\n");
    try {
      const [result] = await run(page);
      expect(result.failed).toBe(0);
      expect(result.checked).toBe(2);
    } finally {
      await blocker?.stop(true);
    }
  });

  test("more apps, on ports 3000 to 3010, each get a free port of their own", async () => {
    const serve = fence(
      'ts title="serve.ts"',
      [
        "const server = Bun.serve({",
        "  port: Number(process.env.PORT),",
        "  fetch: () => new Response(process.env.PORT),",
        "});",
        // eslint-disable-next-line no-template-curly-in-string -- a page's code, not a template
        "console.log(`On ${server.port}`);",
      ].join("\n"),
    );
    const ports = [
      3000, 3001, 3002, 3003, 3004, 3005, 3006, 3007, 3008, 3009, 3010,
    ];
    const page = [
      serve,
      ...ports.flatMap((port) => [
        fence('sh title="Terminal"', `PORT=${port} bun serve.ts`),
        fence('text title="You should see"', `On ${port}`),
      ]),
      // Each answers with its own port, so no two servers shared one.
      fence(
        'sh title="Terminal"',
        ports
          .map((port) => `curl -s http://127.0.0.1:${port}/; echo`)
          .join("\n"),
      ),
      fence('text title="You should see"', ports.join("\n")),
    ].join("\n\n");
    // The ports are taken, here or by something else: no app may need its own.
    const blockers = ports.flatMap((port) => {
      try {
        return [Bun.serve({ port, fetch: () => new Response("blocker") })];
      } catch {
        return [];
      }
    });
    try {
      const [result] = await run(page);
      expect(result.lines.filter((line) => !line.startsWith("ok"))).toEqual([]);
      expect(result.checked).toBe(ports.length + 1);
    } finally {
      await Promise.all(blockers.map((blocker) => blocker.stop(true)));
    }
    // Eleven servers, each started and stopped in turn.
  }, 30_000);

  test("a port the page names, printed as text, matches the page", async () => {
    // The program prints 3000 itself (as a scaffolder's "Open http://…" line
    // does), so its output carries the page's port, not the swapped one.
    const page = (says: number) =>
      [
        fence('ts title="next.ts"', "console.log('Open port', 2999 + 1);"),
        fence('sh title="Terminal"', "bun next.ts"),
        fence('text title="You should see"', `Open port ${says}`),
      ].join("\n\n");
    const [same] = await run(page(3000));
    expect(same.failed).toBe(0);
    expect(same.checked).toBe(1);
    // Another of the page's ports is still another port.
    const [other] = await run(page(3001));
    expect(other.failed).toBe(1);
  });

  test("commands run in the reader's folder, and cd moves it", async () => {
    const page = [
      fence('sh title="Terminal"', "mkdir my-app\ncd my-app"),
      fence(
        'ts title="where.ts"',
        'console.log(process.cwd().split("/").at(-1));',
      ),
      fence('sh title="Terminal"', "bun where.ts"),
      fence('text title="You should see"', "my-app"),
    ].join("\n\n");
    const [result] = await run(page);
    expect(result.failed).toBe(0);
    expect(result.checked).toBe(1);
  });

  test("a command that starts by setting a variable runs with it set", async () => {
    const page = [
      fence('ts title="mode.ts"', "console.log(process.env.MODE);"),
      fence('sh title="Terminal"', "MODE=off bun mode.ts"),
      fence('text title="You should see"', "off"),
    ].join("\n\n");
    const [result] = await run(page);
    expect(result.failed).toBe(0);
    expect(result.checked).toBe(1);
  });

  test("a variable set before a command reaches it", async () => {
    const page = [
      fence('ts title="greet.ts"', 'console.log("Hello,", Bun.env.NAME);'),
      fence('sh title="Terminal"', "NAME=Ada bun greet.ts"),
      fence('text title="You should see"', "Hello, Ada"),
    ].join("\n\n");
    const [result] = await run(page);
    expect(result).toEqual({
      lines: ["ok    NAME=Ada bun greet.ts  (line 5)"],
      checked: 1,
      failed: 0,
    });
    expect(execLine("NAME=Ada bun greet.ts")).toBe(
      "NAME=Ada exec bun greet.ts",
    );
    // The control: the shell does not read a variable after exec.
    const before = Bun.spawnSync(["sh", "-c", "exec NAME=Ada true"]);
    expect(before.exitCode).not.toBe(0);
  });

  test("each tab is followed as its own path", async () => {
    const tab = (title: string, word: string) =>
      [
        `<Tab title="${title}">`,
        "",
        fence('ts title="say.ts"', `console.log("${word}");`),
        "",
        "</Tab>",
      ].join("\n");
    const page = [
      ["<Tabs>", tab("One", "one"), tab("Two", "two"), "</Tabs>"].join("\n"),
      fence('sh title="Terminal"', "bun say.ts"),
      "<Tabs>",
      '<Tab title="One">',
      "",
      fence('text title="You should see"', "one"),
      "",
      "</Tab>",
      "</Tabs>",
    ].join("\n\n");
    // A result inside a tab must follow a command in the same tab.
    expect(readSteps("page.mdx", page).problems).toEqual([
      'page.mdx:28: "You should see" follows no Terminal block',
    ]);
    const fair = page.replace(
      /<Tabs>\n\n<Tab title="One">[\s\S]*$/,
      fence('text title="You should see"', "one"),
    );
    const steps = readSteps("page.mdx", fair).steps;
    expect(paths(steps)).toHaveLength(2);
    const [first, second] = await run(fair);
    expect(first.failed).toBe(0);
    // The second tab's file prints "two": the page claims "one" for both.
    expect(second.failed).toBe(1);
  });
});

describe("a page that does not", () => {
  test("a false claim fails, showing both texts (the negative control)", async () => {
    const [result] = await run(HELLO.replace("Hello,\nworld", "Hello,\nWorld"));
    expect(result.failed).toBe(1);
    expect(result.lines[0]).toBe(
      [
        "FAIL  bun hello.ts  (line 8): a line differs",
        "  the page says:",
        "    Hello,",
        "    World",
        "  it printed:",
        "    Hello,",
        "    world",
      ].join("\n"),
    );
  });

  test("printing more than the page says fails", async () => {
    const [result] = await run(
      HELLO.replace("Hello,\nworld\n```", "Hello,\n```"),
    );
    expect(result.failed).toBe(1);
  });

  test("printing less fails", async () => {
    const [result] = await run(
      HELLO.replace("Hello,\nworld\n```", "Hello,\nworld\nand more\n```"),
    );
    expect(result.failed).toBe(1);
    expect(result.lines[0]).toContain(
      "ended with status 0, printing something else",
    );
  });

  test("a command that fails stops the run, with its output", async () => {
    const [result] = await run(fence('sh title="Terminal"', "bun missing.ts"));
    expect(result.failed).toBe(1);
    expect(result.lines[0]).toStartWith(
      "FAIL  bun missing.ts  (line 1): exited with 1",
    );
    expect(result.lines[0]).toContain("missing.ts");
  });

  test("a command that keeps running with nothing to see fails", async () => {
    const page = [
      fence('ts title="forever.ts"', "setInterval(() => {}, 1000);"),
      fence('sh title="Terminal"', "bun forever.ts"),
    ].join("\n\n");
    const [result] = await run(page, { command: 1000 });
    expect(result.lines[0]).toContain("still running after 1 s");
  });

  test("a result that follows no command, and a file outside the folder, are refused", () => {
    const page = [
      fence('text title="You should see"', "x"),
      fence('ts title="../escape.ts"', ""),
    ].join("\n\n");
    expect(readSteps("page.mdx", page).problems).toEqual([
      'page.mdx:1: "You should see" follows no Terminal block',
      'page.mdx:5: the file "../escape.ts" is outside the reader\'s folder',
    ]);
  });
});

/** Bun's own warning about a slow install cache, as it prints it with colours off. */
const SLOW_CACHE =
  "warn: Slow filesystem detected. If /tmp/reader/home/.bun/install/cache is a network drive, consider setting $BUN_INSTALL_CACHE_DIR to a local folder.";

describe("Bun's slow-cache warning", () => {
  /** HELLO, printing `extra` after its two lines, in pieces `ms` apart. */
  const page = (extra: string[], ms = 0) =>
    HELLO.replace(
      'console.log("Hello,");\nconsole.log("world");',
      [
        'console.log("Hello,");',
        'console.log("world");',
        ...extra.map(
          (part) =>
            `await Bun.sleep(${ms}); process.stderr.write(${JSON.stringify(part)});`,
        ),
      ].join("\n"),
    );

  test("is not the page's: a program that prints it still matches", async () => {
    const [result] = await run(page([`${SLOW_CACHE}\n`]));
    expect(result.failed).toBe(0);
  });

  test("is judged once its line ends, when it arrives in pieces", async () => {
    const [result] = await run(
      page([SLOW_CACHE.slice(0, 20), `${SLOW_CACHE.slice(20)}\n`], 150),
    );
    expect(result.failed).toBe(0);
  });

  test("anything else still fails: a line like it, and more after it (the negative controls)", async () => {
    const [like] = await run(
      page([`${SLOW_CACHE.replace("network drive", "network share")}\n`]),
    );
    expect(like.failed).toBe(1);
    expect(like.lines[0]).toContain("it printed more than the page says");
    const [more] = await run(page([`${SLOW_CACHE}\nand more\n`]));
    expect(more.failed).toBe(1);
    const [unfinished] = await run(page(["half a line"], 0));
    expect(unfinished.failed).toBe(1);
  });
});

describe("a process a page leaves running", () => {
  test("fails the page, and is killed", async () => {
    const page = [
      fence(
        'ts title="leave.ts"',
        [
          'const left = Bun.spawn(["sleep", "60"], { stdio: ["ignore", "ignore", "ignore"], detached: true });',
          "left.unref();",
          'console.log("Started");',
        ].join("\n"),
      ),
      fence('sh title="Terminal"', "bun leave.ts"),
      fence('text title="You should see"', "Started"),
    ].join("\n\n");
    const [result] = await run(page);
    expect(result.failed).toBe(1);
    const line = result.lines.find((text) => text.includes("left running"));
    expect(line).toContain(
      "left running in the page's folder after its commands were stopped",
    );
    expect(line).toContain("sleep 60");
    const pid = Number(/pid (\d+): sleep 60/.exec(line ?? "")?.[1]);
    expect(pid).toBeGreaterThan(0);
    let alive = true;
    for (let i = 0; i < 50 && alive; i++) {
      try {
        process.kill(pid, 0);
        await Bun.sleep(20);
      } catch {
        alive = false;
      }
    }
    expect(alive, "the left process, after the run").toBe(false);
  });

  test("a page whose processes all end passes (the negative control)", async () => {
    const [result] = await run(HELLO);
    expect(result.failed).toBe(0);
  });
});

test("plain drops colours, carriage returns and trailing space", () => {
  expect(plain("\u001B[32mok\u001B[0m  \r\nnext\n\n")).toBe("ok\nnext");
});

describe("the registry", () => {
  test("builds a package's dist/ before packing it, and leaves the folder as it was", async () => {
    // A package that ships a built dist/, as @bunnery/ui ships its dashboards.
    const folder = await mkdtemp(join(scratch, "builds-"));
    await Bun.write(
      join(folder, "package.json"),
      JSON.stringify({
        name: "builds-dist",
        version: "1.0.0",
        files: ["dist", "lib"],
        scripts: { build: "bun build.ts" },
      }),
    );
    await Bun.write(join(folder, "lib/index.js"), "export const a = 1;\n");
    await Bun.write(
      join(folder, "build.ts"),
      'await Bun.write("dist/app.js", "built");\n',
    );
    const listed = async (build: boolean) => {
      const out = await mkdtemp(join(scratch, "packed-"));
      const packed = await pack(folder, out, { build });
      const tar = Bun.spawnSync([
        "tar",
        "-tzf",
        join(out, folder.replace(/^.*\//, ""), packed.file),
      ]);
      return tar.stdout.toString();
    };
    expect(buildsDist({ scripts: { build: "x" }, files: ["dist/"] })).toBe(
      true,
    );
    expect(buildsDist({ scripts: { test: "x" }, files: ["dist"] })).toBe(false);
    expect(await listed(true)).toContain("package/dist/app.js");
    expect(existsSync(join(folder, "dist"))).toBe(false);
    // The negative control: packed without the build, dist/ is missing, as
    // it was for @bunnery/ui's jobs dashboard (a 500 on its page).
    expect(await listed(false)).not.toContain("package/dist/app.js");
  });

  test("installs a package of this checkout, not the one on npm", async () => {
    const dir = await mkdtemp(join(scratch, "registry-"));
    // Upstream is nowhere: nothing may come from npm.
    const registry = await startRegistry({
      repo: REPO,
      dir: join(dir, "tarballs"),
      upstream: "http://127.0.0.1:9",
    });
    try {
      const project = join(dir, "project");
      await Bun.write(
        join(project, "package.json"),
        JSON.stringify({ name: "reader", private: true }),
      );
      const add = Bun.spawn(["bun", "add", "@bunnery/contract"], {
        cwd: project,
        env: readerEnv(join(dir, "home"), registry.url),
        stdout: "pipe",
        stderr: "pipe",
      });
      const output = `${await new Response(add.stdout).text()}${await new Response(add.stderr).text()}`;
      expect({ code: await add.exited, output }).toMatchObject({ code: 0 });
      const ours = (path: string) =>
        readFileSync(join(REPO, "packages/contract", path), "utf8");
      const installed = join(project, "node_modules/@bunnery/contract");
      expect(readFileSync(join(installed, "lib/index.ts"), "utf8")).toBe(
        ours("lib/index.ts"),
      );
      const { version } = JSON.parse(ours("package.json")) as {
        version: string;
      };
      const manifest = JSON.parse(
        readFileSync(join(project, "package.json"), "utf8"),
      ) as { dependencies: Record<string, string> };
      expect(manifest.dependencies["@bunnery/contract"]).toBe(`^${version}`);
      expect(registry.packed()).toEqual(["@bunnery/contract"]);
      // The machine's own install cache was not used.
      expect(existsSync(join(dir, "home/.bun/install/cache"))).toBe(true);
      expect((await fetch(`${registry.url}@bunnery%2fnothing`)).status).toBe(
        404,
      );
    } finally {
      await registry.stop();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("execLine", () => {
  test("puts a command's leading settings before exec", () => {
    expect(execLine("bun run dev")).toBe("exec bun run dev");
    expect(execLine("PORT=3000 bun run dev")).toBe(
      "PORT=3000 exec bun run dev",
    );
    expect(execLine("A=1 B=x/y bun x.ts --flag=2")).toBe(
      "A=1 B=x/y exec bun x.ts --flag=2",
    );
    // Run by sh, the setting reaches the program.
    const run = (line: string) =>
      Bun.spawnSync(["sh", "-c", `${line} 2>&1`], { stdin: "ignore" })
        .stdout.toString()
        .trim();
    expect(run(execLine("GREETING=hi printenv GREETING"))).toBe("hi");
    // The negative control: after exec, sh looks for a program by that name.
    expect(run("exec GREETING=hi printenv GREETING")).toContain("not found");
  });
});
