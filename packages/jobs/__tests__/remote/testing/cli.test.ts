/**
 * The `bunnery-jobs` command: `conform` exits 0 on a conforming executor and
 * 1 on a broken one, 2 for a usage error, and never takes a secret on the
 * command line. The last test runs the real file as a process, over a
 * socket.
 */
import type { CommandIO } from "../../../lib/cli/main";
import process from "node:process";
import { afterAll, describe, expect, it } from "bun:test";
import { run } from "../../../lib/cli/main";
import { createRemoteExecutor } from "../../../lib/remote";
import { serveHttp } from "../../../lib/remote/serve/index";
import { SECRET } from "../../helpers/remoteExecutor";

const URL_IN_PROCESS = "http://executor.test/jobs";
const MAIN = new URL("../../../lib/cli/main.ts", import.meta.url).pathname;

const reference = createRemoteExecutor({
  secret: SECRET,
  name: "reference",
  handlers: { echo: (job) => job.data },
});

/** An executor that answers its handshake and refuses every job. */
const broken = createRemoteExecutor({
  secret: SECRET,
  name: "broken",
  handlers: {
    echo: () => {
      throw new Error("never echoes");
    },
  },
});

/** I/O over an in-process executor, with `env` and `files`. */
function io(
  executor: (request: Request) => Promise<Response>,
  env: Record<string, string> = { BUN_JOBS_SECRET: SECRET },
  files: Record<string, string> = {},
): CommandIO {
  return {
    env,
    readFile: async (path) => {
      const text = files[path];
      if (text === undefined) {
        throw new Error(`ENOENT: ${path}`);
      }
      return text;
    },
    fetch: executor,
  };
}

const servers: { stop: () => Promise<void> | void }[] = [];
afterAll(async () => {
  await Promise.all(servers.map(async (server) => await server.stop()));
});

describe("bunnery-jobs conform", () => {
  it("exits 0 with the checklist for a conforming executor, the secret from BUN_JOBS_SECRET", async () => {
    const result = await run(
      ["conform", URL_IN_PROCESS, "--echo", "echo"],
      io(reference),
    );
    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("Result: conforms");
    expect(result.stdout).not.toContain(SECRET);
  });

  it("reads the secret from --secret-file, and prints JSON with --json", async () => {
    const result = await run(
      [
        "conform",
        URL_IN_PROCESS,
        "--echo",
        "echo",
        "--secret-file",
        "/s",
        "--json",
      ],
      io(reference, {}, { "/s": `${SECRET}\n` }),
    );
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout) as {
      ok: boolean;
      checks: unknown[];
    };
    expect(report.ok).toBe(true);
    expect(report.checks.length).toBeGreaterThan(30);
  });

  it("exits 1 when a must check fails", async () => {
    const result = await run(
      ["conform", URL_IN_PROCESS, "--echo", "echo"],
      io(broken),
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("executor.invoke.completed");
  });

  it("exits 1 under the wrong secret: the control for the secret actually being used", async () => {
    const result = await run(
      ["conform", URL_IN_PROCESS, "--echo", "echo"],
      io(reference, {
        BUN_JOBS_SECRET: "a-different-secret-of-32-characters!",
      }),
    );
    expect(result.status).toBe(1);
  });

  it("refuses --secret, naming why, and does not echo it", async () => {
    const result = await run(
      [
        "conform",
        URL_IN_PROCESS,
        "--echo",
        "echo",
        "--secret",
        "on-the-command-line",
      ],
      io(reference),
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("BUN_JOBS_SECRET");
    expect(result.stderr).not.toContain("on-the-command-line");
  });

  it("exits 2 for a usage error: no secret, no --echo, no command, a bad scheme, an unreadable file", async () => {
    const cases: [string[], CommandIO, string][] = [
      [
        ["conform", URL_IN_PROCESS, "--echo", "echo"],
        io(reference, {}),
        "No secret",
      ],
      [["conform", URL_IN_PROCESS], io(reference), "--echo <name> is required"],
      [[], io(reference), "Name a command"],
      [["serve"], io(reference), "Unknown command: serve"],
      [
        ["conform", "ftp://executor.test/", "--echo", "echo"],
        io(reference),
        "ftp:",
      ],
      [
        [
          "conform",
          URL_IN_PROCESS,
          "--echo",
          "echo",
          "--secret-file",
          "/missing",
        ],
        io(reference, {}),
        "Could not read the secret file",
      ],
      [
        ["conform", URL_IN_PROCESS, "--echo", "echo", "--timeout", "soon"],
        io(reference),
        "--timeout",
      ],
    ];
    for (const [args, given, message] of cases) {
      const result = await run(args, given);
      expect(result.status, args.join(" ")).toBe(2);
      expect(result.stderr, args.join(" ")).toContain(message);
    }
  });

  it("runs as a command over a socket", async () => {
    const server = serveHttp(reference, {
      port: 0,
      hostname: "127.0.0.1",
      path: "/jobs",
    });
    servers.push(server);
    const proc = Bun.spawn(
      [process.execPath, MAIN, "conform", server.url.href, "--echo", "echo"],
      {
        env: { ...process.env, BUN_JOBS_SECRET: SECRET },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, code] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);
    expect(code, stdout).toBe(0);
    expect(stdout).toContain("Result: conforms");
  });
});
