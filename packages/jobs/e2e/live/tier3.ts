/**
 * The tier-3 run: the reference executor on a real platform, held to the
 * conformance kit over the real network. Run by hand, before a release, by
 * somebody with an account on the platform. Never in CI, and never by
 * default: every command here is offline unless it says otherwise.
 *
 * ```text
 * bun tier3.ts build <platform> [--out <dir>]
 *     Bundles the reference executor for the platform (an adapter, the echo
 *     handler and the executors' handler contract) and writes what the
 *     platform deploys. Offline.
 * bun tier3.ts deploy <platform> [--out <dir>] [--run]
 *     Prints the commands that deploy that bundle. Only with --run does it
 *     execute them, with the platform's own CLI and your credentials, which
 *     costs money. The secret is read from BUN_JOBS_SECRET in the
 *     environment and piped in by the shell's printf, so no process's
 *     arguments carry it. The commands follow each CLI's documentation and
 *     have not been run from here: check them before --run.
 * bun tier3.ts conform <platform> --url <url> [--records <dir>] [--no-record]
 *     Runs conformRemoteExecutor against the deployed executor, with the
 *     handlers tier on, and writes a record to records/ (the platform, the
 *     origin, the Bun revision, the package version and every check).
 * bun tier3.ts selftest
 *     The script's own check, offline: builds every bundle, serves each
 *     locally through a stand-in for its platform, conforms it, writes the
 *     records into a temporary folder, and checks that a wrong secret fails.
 *     A stand-in proves the script, never the platform.
 * ```
 *
 * Platforms: `cloudflare` (a Worker), `lambda` (a function behind a
 * Function URL), `azure` (an HTTP trigger, Node.js v4 model) and
 * `container` (`serveHttp()` in a Bun image: Cloud Run, Fly.io, Azure
 * Container Apps, App Runner, any Docker host).
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import type { RemoteConformanceReport } from "../../lib/remote/testing";
import {
  fromAzureResponse,
  fromLambdaResult,
  toAzureRequest,
  toLambdaEvent,
} from "../../__tests__/helpers/adapterHosts";
import type {
  AzureHttpRequest,
  AzureHttpResponseInit,
} from "../../lib/remote/adapters/azure";
import type {
  LambdaHttpEvent,
  LambdaHttpResult,
} from "../../lib/remote/adapters/lambda";
import { JOBS_VERSION } from "../../lib/shared/constants";
import {
  assertConformance,
  conformRemoteExecutor,
} from "../../lib/remote/testing";

/** The platforms this script knows. */
export const PLATFORMS = [
  "cloudflare",
  "lambda",
  "azure",
  "container",
] as const;

/** One of {@link PLATFORMS}. */
export type Platform = (typeof PLATFORMS)[number];

/** The handler names of the executors' contract, as the kit's `handlers` option takes them. */
export const CONTRACT = {
  progress: "progress",
  fail: "fail",
  fatal: "fatal",
  slow: "slow",
} as const;

/** The path a container's executor is mounted at. */
const CONTAINER_PATH = "/jobs";

/** The function name, Worker name and service name the printed commands use. */
const NAME = "bun-jobs-tier3";

/** Where an absolute import of this package's source points, for the generated entries. */
function source(path: string): string {
  return JSON.stringify(new URL(`../../lib/${path}`, import.meta.url).pathname);
}

/**
 * The executors' handler contract, as source: the same five handlers every
 * reference executor runs. `UnrecoverableJobError` is matched by its name, so
 * a local class keeps the bundle free of the package's server code.
 */
const HANDLERS = `
class UnrecoverableJobError extends Error {
  name = "UnrecoverableJobError";
}
const pause = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(ms, 1));
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
export const handlers = {
  echo: (job) => job.data,
  progress: async (job) => {
    await job.updateProgress(50);
    await job.log("half way");
    return { done: true };
  },
  fail: (job) => {
    throw new Error(job.data?.message ?? "failed");
  },
  fatal: () => {
    throw new UnrecoverableJobError("fatal");
  },
  slow: async (job, ctx) => {
    const { ms = 1000, everyMs } = job.data ?? {};
    const begun = Date.now();
    let reported = 0;
    while (Date.now() - begun < ms && !ctx.signal.aborted) {
      await pause(Math.min(everyMs ?? ms, ms - (Date.now() - begun), 50), ctx.signal);
      if (everyMs !== undefined && Date.now() - begun >= (reported + 1) * everyMs) {
        reported += 1;
        await job.updateProgress(Math.min(99, Math.round(((Date.now() - begun) / ms) * 100)));
      }
    }
    if (ctx.signal.aborted) throw new Error("cancelled");
    return { slept: ms };
  },
};
`;

/** One file the build writes: its name in the output folder and its contents, or the entry to bundle into it. */
interface Output {
  /** The file's name in the output folder. */
  readonly name: string;
  /** Source to bundle into it, for one of `target`. */
  readonly entry?: string;
  /** The bundler's target. */
  readonly target?: "browser" | "node" | "bun";
  /** Written as it is, unbundled. */
  readonly text?: string;
}

/** What each platform deploys: the files, and the commands that deploy them. */
interface Recipe {
  /** The files the build writes. */
  readonly outputs: readonly Output[];
  /** The deploy commands, run in the output folder; `$BUN_JOBS_SECRET` is the shell's, never expanded here. */
  readonly deploy: readonly string[];
  /** What the deployed URL looks like, for `conform --url`. */
  readonly url: string;
}

/** Each platform's recipe. */
export const RECIPES: Readonly<Record<Platform, Recipe>> = {
  cloudflare: {
    outputs: [
      {
        name: "worker.js",
        target: "browser",
        entry: `${HANDLERS}
import { createCloudflareHandler } from ${source("remote/adapters/cloudflare.ts")};
export default createCloudflareHandler({
  secret: (env) => env.BUN_JOBS_SECRET,
  name: "${NAME}",
  handlers,
});
`,
      },
    ],
    deploy: [
      `bunx wrangler deploy worker.js --name ${NAME} --compatibility-date 2026-12-01`,
      `printf %s "$BUN_JOBS_SECRET" | bunx wrangler secret put BUN_JOBS_SECRET --name ${NAME}`,
    ],
    url: `https://${NAME}.<account>.workers.dev/jobs`,
  },
  lambda: {
    outputs: [
      {
        name: "index.mjs",
        target: "node",
        entry: `${HANDLERS}
import { createLambdaHandler } from ${source("remote/adapters/lambda.ts")};
export const handler = createLambdaHandler({
  secret: process.env.BUN_JOBS_SECRET,
  name: "${NAME}",
  handlers,
});
`,
      },
    ],
    deploy: [
      "zip -q function.zip index.mjs",
      `aws lambda create-function --function-name ${NAME} --runtime nodejs22.x --handler index.handler --zip-file fileb://function.zip --timeout 900 --memory-size 512 --role "$LAMBDA_ROLE_ARN"`,
      `aws lambda wait function-active-v2 --function-name ${NAME}`,
      `printf '{"Variables":{"BUN_JOBS_SECRET":"%s"}}' "$BUN_JOBS_SECRET" | aws lambda update-function-configuration --function-name ${NAME} --environment file:///dev/stdin`,
      `aws lambda create-function-url-config --function-name ${NAME} --auth-type NONE`,
      `aws lambda add-permission --function-name ${NAME} --statement-id url --action lambda:InvokeFunctionUrl --principal "*" --function-url-auth-type NONE`,
    ],
    url: "https://<id>.lambda-url.<region>.on.aws/jobs",
  },
  azure: {
    outputs: [
      {
        name: "handler.mjs",
        target: "node",
        entry: `${HANDLERS}
import { createAzureHandler } from ${source("remote/adapters/azure.ts")};
export const handler = createAzureHandler({
  secret: process.env.BUN_JOBS_SECRET,
  name: "${NAME}",
  handlers,
});
`,
      },
      {
        name: "index.mjs",
        text: `import { app } from "@azure/functions";
import { handler } from "./handler.mjs";
app.http("jobs", {
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  route: "jobs/{*rest}",
  handler,
});
`,
      },
      {
        name: "package.json",
        text: `${JSON.stringify(
          {
            name: NAME,
            private: true,
            type: "module",
            main: "index.mjs",
            dependencies: { "@azure/functions": "4.17.1" },
          },
          null,
          2,
        )}\n`,
      },
      {
        name: "host.json",
        text: `${JSON.stringify(
          {
            version: "2.0",
            functionTimeout: "00:10:00",
            extensionBundle: {
              id: "Microsoft.Azure.Functions.ExtensionBundle",
              version: "[4.*, 5.0.0)",
            },
          },
          null,
          2,
        )}\n`,
      },
    ],
    deploy: [
      "npm install --omit=dev --ignore-scripts",
      `printf '[{"name":"BUN_JOBS_SECRET","value":"%s","slotSetting":false}]' "$BUN_JOBS_SECRET" | az functionapp config appsettings set --name "$AZURE_FUNCTION_APP" --resource-group "$AZURE_RESOURCE_GROUP" --settings @/dev/stdin`,
      `func azure functionapp publish "$AZURE_FUNCTION_APP" --javascript`,
    ],
    url: "https://<app>.azurewebsites.net/api/jobs",
  },
  container: {
    outputs: [
      {
        name: "server.js",
        target: "bun",
        entry: `${HANDLERS}
import { createRemoteExecutor } from ${source("remote/index.ts")};
import { serveHttp } from ${source("remote/serve/index.ts")};
const server = serveHttp(
  createRemoteExecutor({ secret: process.env.BUN_JOBS_SECRET, name: "${NAME}", handlers }),
  { path: "${CONTAINER_PATH}", port: Number(process.env.PORT ?? 8080) },
);
console.log(JSON.stringify({ listening: server.url.href }));
`,
      },
      {
        name: "Dockerfile",
        text: `FROM oven/bun:1.5
WORKDIR /app
COPY server.js .
ENV PORT=8080
EXPOSE 8080
CMD ["bun", "server.js"]
`,
      },
    ],
    deploy: [
      `printf 'BUN_JOBS_SECRET: "%s"\n' "$BUN_JOBS_SECRET" | gcloud run deploy ${NAME} --source . --region "$GCP_REGION" --allow-unauthenticated --timeout 3600 --env-vars-file /dev/stdin`,
    ],
    url: `https://${NAME}-<hash>.<region>.run.app${CONTAINER_PATH}`,
  },
};

/** The folder a platform's build goes to by default. */
function defaultOut(platform: Platform): string {
  return new URL(`./.build/${platform}/`, import.meta.url).pathname;
}

/** Text a server-only module leaves in a bundle: a browser bundle must hold none. */
const SERVER_MARKERS = [
  /\bfrom\s*["']node:/,
  /\brequire\(["']node:/,
  /\bBun\.serve\(/,
];

/**
 * Bundles the reference executor for `platform` into `out` and writes the
 * files it deploys with. Offline. A browser bundle (a Worker) is refused if
 * it holds a server module.
 */
export async function build(
  platform: Platform,
  out: string,
): Promise<string[]> {
  const recipe = RECIPES[platform];
  const written: string[] = [];
  const work = await mkdtemp(join(tmpdir(), `tier3-${platform}-`));
  try {
    for (const output of recipe.outputs) {
      const path = join(out, output.name);
      if (output.text !== undefined) {
        await Bun.write(path, output.text);
      } else {
        const entry = join(work, `${output.name}.ts`);
        await Bun.write(entry, output.entry ?? "");
        const result = await Bun.build({
          entrypoints: [entry],
          target: output.target ?? "bun",
          format: "esm",
          throw: false,
        });
        if (!result.success) {
          throw new AggregateError(
            result.logs,
            `the ${platform} bundle did not build`,
          );
        }
        const text = await result.outputs[0].text();
        if (output.target === "browser") {
          const marker = SERVER_MARKERS.find((pattern) => pattern.test(text));
          if (marker !== undefined) {
            throw new Error(
              `the ${platform} bundle holds server code (${marker.source})`,
            );
          }
        }
        await Bun.write(path, text);
      }
      written.push(path);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return written;
}

/** Prints the deploy commands; runs them in `out` only when `run` is set. */
export async function deploy(
  platform: Platform,
  out: string,
  run: boolean,
): Promise<number> {
  const recipe = RECIPES[platform];
  process.stdout.write(`# Deploy ${platform} from ${out}\n`);
  for (const command of recipe.deploy) {
    process.stdout.write(`${command}\n`);
  }
  process.stdout.write(
    `# Then: bun tier3.ts conform ${platform} --url ${recipe.url}\n`,
  );
  if (!run) {
    process.stdout.write(
      "# Printed only. Add --run to execute them, with your credentials.\n",
    );
    return 0;
  }
  if ((process.env.BUN_JOBS_SECRET ?? "").length < 32) {
    process.stderr.write(
      "BUN_JOBS_SECRET must be set, 32 characters or more\n",
    );
    return 1;
  }
  for (const command of recipe.deploy) {
    const child = Bun.spawn(["sh", "-c", command], {
      cwd: out,
      stdio: ["inherit", "inherit", "inherit"],
    });
    const code = await child.exited;
    if (code !== 0) {
      process.stderr.write(`Stopped: \`${command}\` exited ${code}\n`);
      return code;
    }
  }
  return 0;
}

/** A record of one run, as `records/` keeps them. */
export interface Tier3Record {
  /** The platform. */
  readonly platform: Platform;
  /** Where the executor ran: the URL's origin only, never a path or query. */
  readonly origin: string;
  /** When the run started, ISO 8601. */
  readonly at: string;
  /** `bun --revision` of the machine that ran the kit. */
  readonly bun: string;
  /** The package version the kit came from. */
  readonly version: string;
  /** Whether every `must` check passed. */
  readonly ok: boolean;
  /** Every check: its id, level, status and detail. */
  readonly checks: RemoteConformanceReport["checks"];
}

/** Conforms the executor at `url` and returns the report and its record. */
export async function conform(
  platform: Platform,
  url: string,
  secret: string,
  fetch?: (request: Request) => Promise<Response>,
): Promise<{ report: RemoteConformanceReport; record: Tier3Record }> {
  const at = new Date().toISOString();
  const report = await conformRemoteExecutor({
    url,
    secret,
    echoName: "echo",
    handlers: CONTRACT,
    timeoutMs: 30_000,
    ...(fetch === undefined ? {} : { fetch }),
  });
  const record: Tier3Record = {
    platform,
    origin: new URL(url).origin,
    at,
    bun: Bun.revision,
    version: JOBS_VERSION,
    ok: report.ok,
    checks: report.checks,
  };
  return { report, record };
}

/** Writes `record` into `dir` as `<platform>-<date>.json`; returns its path. */
export async function writeRecord(
  record: Tier3Record,
  dir: string,
): Promise<string> {
  const path = join(dir, `${record.platform}-${record.at.slice(0, 10)}.json`);
  await Bun.write(path, `${JSON.stringify(record, null, 2)}\n`);
  return path;
}

/** A platform stand-in on loopback: its URL and a stop. */
interface StandIn {
  /** The URL to conform. */
  readonly url: string;
  /** Stops it. */
  readonly stop: () => Promise<void>;
}

/**
 * Serves a built bundle locally, through a stand-in for its platform, with
 * `secret` as the executor's: the Worker's `fetch(request, env, ctx)`, a
 * Function URL's event, an Azure trigger's request, or the container's own
 * process. A stand-in proves the build and this script, not the platform.
 */
async function standIn(
  platform: Platform,
  out: string,
  secret: string,
): Promise<StandIn> {
  const serve = (fetch: (request: Request) => Promise<Response>): StandIn => {
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
    return {
      url: new URL("/jobs", server.url).href,
      stop: async () => {
        await server.stop(true);
      },
    };
  };
  if (platform === "container") {
    const child = Bun.spawn([process.execPath, join(out, "server.js")], {
      env: { ...process.env, BUN_JOBS_SECRET: secret, PORT: "0" },
      stdout: "pipe",
      stderr: "inherit",
    });
    const reader = child.stdout.getReader();
    let text = "";
    while (!text.includes("\n")) {
      const { done, value } = await reader.read();
      if (done) {
        throw new Error("the container's server exited before it listened");
      }
      text += new TextDecoder().decode(value);
    }
    reader.releaseLock();
    const { listening } = JSON.parse(text.slice(0, text.indexOf("\n"))) as {
      listening: string;
    };
    return {
      url: new URL(CONTAINER_PATH, listening.replace("0.0.0.0", "127.0.0.1"))
        .href,
      stop: async () => {
        child.kill();
        await child.exited;
      },
    };
  }
  // The bundles read the secret when they load, as on the platform.
  const before = process.env.BUN_JOBS_SECRET;
  process.env.BUN_JOBS_SECRET = secret;
  try {
    const file = join(
      out,
      platform === "cloudflare"
        ? "worker.js"
        : platform === "lambda"
          ? "index.mjs"
          : "handler.mjs",
    );
    const module = (await import(
      `${file}?secret=${encodeURIComponent(secret.slice(-6))}`
    )) as {
      default?: {
        fetch: (
          request: Request,
          env: unknown,
          ctx: unknown,
        ) => Promise<Response>;
      };
      handler?: (event: unknown, context?: unknown) => Promise<unknown>;
    };
    if (platform === "cloudflare") {
      const worker = module.default!;
      const waiting: Promise<unknown>[] = [];
      // One env for the isolate's life, as workerd passes it: the adapter
      // keeps one executor per env.
      const env = { BUN_JOBS_SECRET: secret };
      return serve(
        async (request) =>
          await worker.fetch(request, env, {
            waitUntil: (promise: Promise<unknown>) => waiting.push(promise),
            passThroughOnException: () => {},
          }),
      );
    }
    const handler = module.handler!;
    if (platform === "lambda") {
      return serve(async (request) => {
        const [event] = await toLambdaEvent(request);
        return fromLambdaResult(
          (await handler(event satisfies LambdaHttpEvent)) as LambdaHttpResult,
        );
      });
    }
    return serve(async (request) => {
      const [azure] = toAzureRequest(request);
      return fromAzureResponse(
        (await handler(
          azure satisfies AzureHttpRequest,
        )) as AzureHttpResponseInit,
      );
    });
  } finally {
    if (before === undefined) {
      delete process.env.BUN_JOBS_SECRET;
    } else {
      process.env.BUN_JOBS_SECRET = before;
    }
  }
}

/** A placeholder secret for the selftest only. */
const SELFTEST_SECRET = "tier3-selftest-placeholder-secret-0001";

/** The selftest: every platform built, stood in for, conformed and recorded; a wrong secret fails. */
export async function selftest(): Promise<number> {
  const records = await mkdtemp(join(tmpdir(), "tier3-records-"));
  let failed = 0;
  try {
    for (const platform of PLATFORMS) {
      const out = await mkdtemp(join(tmpdir(), `tier3-${platform}-out-`));
      try {
        await build(platform, out);
        const host = await standIn(platform, out, SELFTEST_SECRET);
        try {
          const { report, record } = await conform(
            platform,
            host.url,
            SELFTEST_SECRET,
          );
          const path = await writeRecord(record, records);
          const read = (await Bun.file(path).json()) as Tier3Record;
          const passed = report.checks.filter(
            (check) => check.status === "pass",
          ).length;
          try {
            assertConformance(report);
            if (
              read.checks.length !== report.checks.length ||
              read.origin.includes("/jobs")
            ) {
              throw new Error("the record does not match the report");
            }
            process.stdout.write(
              `ok    ${platform}: ${passed} checks pass, recorded\n`,
            );
          } catch (error) {
            failed += 1;
            process.stdout.write(`FAIL  ${platform}: ${String(error)}\n`);
          }
        } finally {
          await host.stop();
        }
        // The control: the executor holds another secret, so the kit must fail.
        const wrong = await standIn(
          platform,
          out,
          "tier3-selftest-a-different-secret-0002",
        );
        try {
          const { report } = await conform(
            platform,
            wrong.url,
            SELFTEST_SECRET,
          );
          if (report.ok) {
            failed += 1;
            process.stdout.write(
              `FAIL  ${platform}: the control passed with a wrong secret\n`,
            );
          } else {
            process.stdout.write(
              `ok    ${platform}: a wrong secret fails, as it must\n`,
            );
          }
        } finally {
          await wrong.stop();
        }
      } finally {
        await rm(out, { recursive: true, force: true });
      }
    }
  } finally {
    await rm(records, { recursive: true, force: true });
  }
  return failed === 0 ? 0 : 1;
}

/** Parses the command line and runs one command; resolves to the exit status. */
export async function main(argv: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      out: { type: "string" },
      url: { type: "string" },
      records: { type: "string" },
      "no-record": { type: "boolean" },
      run: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  const [command, name] = positionals;
  if (values.help === true || command === undefined) {
    process.stdout.write(
      "bun tier3.ts build|deploy|conform <platform> … | selftest   (see the file's header)\n",
    );
    return command === undefined && values.help !== true ? 1 : 0;
  }
  if (command === "selftest") {
    return await selftest();
  }
  const platform = PLATFORMS.find((one) => one === name);
  if (platform === undefined) {
    process.stderr.write(`Name a platform: ${PLATFORMS.join(", ")}\n`);
    return 1;
  }
  const out = values.out ?? defaultOut(platform);
  if (command === "build") {
    for (const path of await build(platform, out)) {
      process.stdout.write(`wrote ${path}\n`);
    }
    return 0;
  }
  if (command === "deploy") {
    return await deploy(platform, out, values.run === true);
  }
  if (command === "conform") {
    const secret = process.env.BUN_JOBS_SECRET ?? "";
    if (values.url === undefined || secret.length < 32) {
      process.stderr.write(
        "conform needs --url and BUN_JOBS_SECRET (32 characters or more) in the environment\n",
      );
      return 1;
    }
    const { report, record } = await conform(platform, values.url, secret);
    process.stdout.write(`${report.toMarkdown()}\n`);
    if (values["no-record"] !== true) {
      const dir =
        values.records ?? new URL("./records/", import.meta.url).pathname;
      process.stdout.write(`recorded ${await writeRecord(record, dir)}\n`);
    }
    return report.ok ? 0 : 1;
  }
  process.stderr.write(`Unknown command ${command}\n`);
  return 1;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
