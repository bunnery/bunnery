/**
 * The runtime adapters pass the runtime adapter kit when they run on Node.js,
 * not only on Bun: the Lambda, Azure and HTTP handlers, bundled with
 * `target: "node"` (`fixtures/node-adapters.ts`) and run under the `node` on
 * PATH. The kit runs here and sends each request to that process, so every
 * check is answered by the adapter on Node.
 *
 * Node.js 24 has `Uint8Array.fromBase64` and `toBase64` only behind
 * `--js-base-64`; the adapters must not need them. Skips visibly when no
 * `node` is found.
 */
import type { Subprocess } from "bun";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { runRuntimeAdapterConformance } from "../../../lib/remote/testing/adapter";
import { SECRET } from "../../helpers/remoteExecutor";

const NODE = Bun.which("node");

/** An answer from the Node process, read from one line. */
interface Answer {
  readonly status: number;
  readonly headers: [string, string][];
  readonly body: string;
}

/** The answer in a line, `ready` for the start line, or `undefined`. */
function readAnswer(
  line: string,
): { id: number; answer?: Answer; error?: string } | "ready" | undefined {
  const value: unknown = JSON.parse(line);
  if (typeof value !== "object" || value === null) return undefined;
  if ("ready" in value) return "ready";
  if (!("id" in value) || typeof value.id !== "number") return undefined;
  if ("error" in value) {
    return {
      id: value.id,
      error: typeof value.error === "string" ? value.error : "no message",
    };
  }
  if (!("response" in value)) return undefined;
  const response = value.response;
  if (typeof response !== "object" || response === null) return undefined;
  if (
    !("status" in response) ||
    typeof response.status !== "number" ||
    !("body" in response) ||
    typeof response.body !== "string" ||
    !("headers" in response) ||
    !Array.isArray(response.headers)
  ) {
    return undefined;
  }
  const headers: [string, string][] = [];
  for (const pair of response.headers) {
    if (
      Array.isArray(pair) &&
      typeof pair[0] === "string" &&
      typeof pair[1] === "string"
    ) {
      headers.push([pair[0], pair[1]]);
    }
  }
  return {
    id: value.id,
    answer: { status: response.status, headers, body: response.body },
  };
}

/** The checks that did not pass, the streamed ones a buffered platform skips left out. */
function notPassed(report: {
  checks: readonly { id: string; status: string; detail?: string }[];
}): [string, string][] {
  return report.checks
    .filter(
      (c) =>
        c.status !== "pass" &&
        !(c.status === "skip" && c.detail?.startsWith("needs the `")) &&
        !(c.status === "skip" && c.id.startsWith("http-stream.")),
    )
    .map((c) => [c.id, `${c.status}: ${c.detail ?? ""}`]);
}

describe.skipIf(NODE === null)(
  `the runtime adapters on Node.js${NODE === null ? " — SKIPPED: no node on PATH" : ""}`,
  () => {
    let dir = "";
    let child: Subprocess<"pipe", "pipe", "inherit"> | undefined;
    const waiting = new Map<number, (answer: Response | Error) => void>();
    let next = 0;
    let version = "";

    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), "bun-jobs-node-adapters-"));
      const built = await Bun.build({
        entrypoints: [
          new URL("./fixtures/node-adapters.ts", import.meta.url).pathname,
        ],
        target: "node",
        outdir: dir,
        naming: "adapters.mjs",
      });
      expect(
        built.success,
        built.logs.map((log) => log.message).join("\n"),
      ).toBe(true);
      const node = NODE ?? "node";
      version = (await Bun.$`${node} --version`.text()).trim();
      const started = Promise.withResolvers<void>();
      child = Bun.spawn([node, join(dir, "adapters.mjs"), SECRET], {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      void (async () => {
        let buffered = "";
        for await (const chunk of child.stdout.pipeThrough(
          new TextDecoderStream(),
        )) {
          buffered += chunk;
          let end = buffered.indexOf("\n");
          while (end !== -1) {
            const read = readAnswer(buffered.slice(0, end));
            buffered = buffered.slice(end + 1);
            end = buffered.indexOf("\n");
            if (read === "ready") {
              started.resolve();
            } else if (read !== undefined) {
              const settle = waiting.get(read.id);
              waiting.delete(read.id);
              settle?.(
                read.answer === undefined
                  ? new Error(`node: ${read.error ?? "no answer"}`)
                  : new Response(Uint8Array.fromBase64(read.answer.body), {
                      status: read.answer.status,
                      headers: read.answer.headers,
                    }),
              );
            }
          }
        }
      })();
      await started.promise;
    }, 30_000);

    afterAll(async () => {
      child?.kill();
      await child?.exited;
      await rm(dir, { recursive: true, force: true });
    });

    /** The handler the kit calls: `request` answered by `adapter` inside Node. */
    function onNode(adapter: string) {
      return async (request: Request): Promise<Response> => {
        const bytes = new Uint8Array(await request.arrayBuffer());
        const id = next++;
        const answered = Promise.withResolvers<Response | Error>();
        waiting.set(id, answered.resolve);
        await child!.stdin.write(
          `${JSON.stringify({
            id,
            adapter,
            request: {
              url: request.url,
              method: request.method,
              headers: [...request.headers],
              body: bytes.byteLength === 0 ? null : bytes.toBase64(),
            },
          })}\n`,
        );
        await child!.stdin.flush();
        const answer = await answered.promise;
        if (answer instanceof Error) throw answer;
        return answer;
      };
    }

    /** Runs the kit against `adapter` on Node. */
    async function kit(
      adapter: string,
      definition: {
        name: string;
        version: string;
        maxDurationMs?: number;
        maxBodyBytes?: number;
      },
    ) {
      return await runRuntimeAdapterConformance({
        handler: onNode(adapter),
        invoke: (request: Request) => [request] as const,
        toResponse: (response: Response) => response,
        secret: SECRET,
        echoName: "echo",
        definition,
        skip: ["http-stream.stream.answers"],
      });
    }

    it("createLambdaHandler passes the kit", async () => {
      const report = await kit("lambda", {
        name: "@bunnery/jobs/adapters/lambda",
        version: "0.1.0",
        maxDurationMs: 900_000,
        maxBodyBytes: 4_718_592,
      });
      expect(notPassed(report), `${version}\n${report.toMarkdown()}`).toEqual(
        [],
      );
    }, 60_000);

    it("createAzureHandler passes the kit", async () => {
      const report = await kit("azure", {
        name: "@bunnery/jobs/adapters/azure",
        version: "0.1.0",
        maxDurationMs: 225_000,
      });
      expect(notPassed(report), `${version}\n${report.toMarkdown()}`).toEqual(
        [],
      );
    }, 60_000);

    it("createHttpHandler passes the kit", async () => {
      const report = await kit("http", {
        name: "@bunnery/jobs/adapters/http",
        version: "0.1.0",
      });
      expect(notPassed(report), `${version}\n${report.toMarkdown()}`).toEqual(
        [],
      );
    }, 60_000);
  },
);
