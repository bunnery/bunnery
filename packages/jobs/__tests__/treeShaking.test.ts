/**
 * Tree shaking: `package.json`'s `sideEffects` lists exactly the modules that
 * run something at load, the process and thread entry points. Bun's runtime
 * ignores the field, so no other suite can see it being wrong: only a bundle
 * can. Three things are checked:
 *
 * - **the list is complete**: every `lib/` module with a statement that runs
 *   at load is on it, read from each file's syntax tree;
 * - **one export weighs one export**: the root's error class bundles to under
 *   {@link BOUND}. Measured 2026-11-09 (Bun 1.4.4-canary.1+11c367163): 226
 *   bytes with the field, 1,855,737 without, the negative control;
 * - **an entry's effect survives**: `import ".../container-entry"` keeps the
 *   module. Under a plain `false` it bundles to nothing, the negative control;
 * - **the live client costs only who imports it**: a browser app importing a
 *   constant of `./api/contract` carries none of `connectJobsLive()`, and one
 *   importing it carries no @bunnery/encryption code. A statement planted at
 *   the client's load, the negative control, keeps it in.
 *
 * Bytes are a correctness check here, not a benchmark.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { Glob } from "bun";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import ts from "typescript";
import { UNDER_LOAD_TIMEOUT } from "./helpers";

// Database servers, processes or bundles: see UNDER_LOAD_TIMEOUT.
setDefaultTimeout(UNDER_LOAD_TIMEOUT);

const ROOT = resolve(import.meta.dir, "..");

/** The package's manifest, as published. */
const MANIFEST = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
) as { name: string; files: string[]; sideEffects?: unknown };

/** The modules that run at load: what `package.json` must list. */
const EFFECTFUL = [
  // The `bunnery-jobs` command: it runs when executed, and nothing imports it.
  "./lib/cli/main.ts",
  "./lib/provider/testing/racer.ts",
  "./lib/provider/testing/worker.ts",
  "./lib/runner/bootstrap/container-entry.ts",
  "./lib/runner/bootstrap/container-runtime.ts",
  "./lib/runner/bootstrap/spawn-entry.ts",
  "./lib/runner/bootstrap/worker-entry.ts",
];

/** The most the one-export app may weigh, minified (measured: 226 bytes). */
const BOUND = 1024;

/** The one-export app. */
const APP = `import { UnrecoverableJobError } from "${MANIFEST.name}";\nexport const error = UnrecoverableJobError;\n`;

/** An app that imports the container entry for its effect alone. */
const ENTRY_APP = `import "${MANIFEST.name}/container-entry";\n`;

/** A browser app that imports one constant of `./api/contract`, as the jobs UI's code does. */
const CONTRACT_APP = `import { JOBS_API_WS_SUBPROTOCOL } from "${MANIFEST.name}/api/contract";\nexport const protocol = JOBS_API_WS_SUBPROTOCOL;\n`;

/** A browser app that imports the live client. */
const CLIENT_APP = `import { connectJobsLive } from "${MANIFEST.name}/api/contract";\nexport const connect = connectJobsLive;\n`;

/** Text that only the live client (`lib/api/contract/live/client.ts`) carries. */
const CLIENT_TEXT = "The connection went quiet";

/** Text that only @bunnery/encryption's channel carries: the client must not bundle it. */
const ENCRYPTION_TEXT = "bunnery/encryption/1 channel";

/** The most the one-constant contract app may weigh, minified (measured: 396 bytes, as before the client existed). */
const CONTRACT_BOUND = 512;

/** The most the live client app may weigh, minified (measured: 18,004 bytes). */
const CLIENT_BOUND = 32 * 1024;

/** An app that signs with SigV4 alone, from `./provider/auth`. */
const SIGNER_APP = `import { signAwsRequest } from "${MANIFEST.name}/provider/auth";\nexport const sign = signAwsRequest;\n`;

/** An app taking only `resolveGoogleToken`. */
const GOOGLE_TOKEN_APP = `import { resolveGoogleToken } from "${MANIFEST.name}/provider/auth";\nexport const token = resolveGoogleToken;\n`;

/** Text only the Google token helper carries. */
const GOOGLE_TOKEN_TEXT = "urn:ietf:params:oauth:grant-type:jwt-bearer";

/** Text only the Azure token helper carries. */
const AZURE_TOKEN_TEXT = "https://management.azure.com/";

/**
 * Text only the AWS credential chain carries (IMDSv2's token header), which
 * a signer alone must not bundle. Not IMDS's address: Azure's managed
 * identity calls it too.
 */
const CHAIN_TEXT = "x-aws-ec2-metadata-token-ttl-seconds";

/** Text only the signer carries. */
const SIGNER_TEXT = "AWS4-HMAC-SHA256";

/** An app importing the ECS provider alone. */
const ECS_APP = `import { ecsRunTask } from "${MANIFEST.name}/providers/aws";\nexport const ecs = ecsRunTask;\n`;

/** The ECS provider's identity, kept as written in any bundle holding it. */
const ECS_TEXT = "@bunnery/jobs:ecs";

/** An app taking only `lambdaInvoke`. */
const LAMBDA_APP = `import { lambdaInvoke } from "${MANIFEST.name}/providers/aws";\nexport const lambda = lambdaInvoke;\n`;

/** The Lambda provider's identity. */
const LAMBDA_TEXT = "@bunnery/jobs:lambda";

/** An app taking only `flyMachines`. */
const FLY_APP = `import { flyMachines } from "${MANIFEST.name}/providers/fly";\nexport const fly = flyMachines;\n`;

/** The Fly provider's identity. */
const FLY_TEXT = "@bunnery/jobs:fly";

/** An app taking only `createWorkerGateway`. */
const GATEWAY_APP = `import { createWorkerGateway } from "${MANIFEST.name}/gateway";\nexport const gateway = createWorkerGateway;\n`;

/** The gateway's internal provider's identity, kept as written in any bundle holding it. */
const GATEWAY_TEXT = "@bunnery/jobs:gateway";

/** An app taking only `wsListen`, the listener on a port of its own. */
const WS_LISTEN_APP = `import { wsListen } from "${MANIFEST.name}/providers/ws";\nexport const listen = wsListen;\n`;

/** An app taking only `cloudRunJob`. */
const CLOUD_RUN_APP = `import { cloudRunJob } from "${MANIFEST.name}/providers/google";\nexport const cloudRun = cloudRunJob;\n`;

/** The Cloud Run jobs provider's identity. */
const CLOUD_RUN_TEXT = "@bunnery/jobs:cloud-run";

/** An app taking only `cloudRunWorkerPool`. */
const CLOUD_RUN_POOL_APP = `import { cloudRunWorkerPool } from "${MANIFEST.name}/providers/google";\nexport const pool = cloudRunWorkerPool;\n`;

/** The Cloud Run worker pools provider's identity. */
const CLOUD_RUN_POOL_TEXT = "@bunnery/jobs:cloud-run-pool";

/** The Cloud Run jobs provider's identity alone, not the pool's, which it prefixes. */
const CLOUD_RUN_JOB_ONLY = /@bunnery\/jobs:cloud-run(?!-pool)/;

/** An app taking only `acaJob`. */
const ACA_APP = `import { acaJob } from "${MANIFEST.name}/providers/azure";\nexport const aca = acaJob;\n`;

/** The Container Apps jobs provider's identity. */
const ACA_TEXT = "@bunnery/jobs:aca";

/** An app taking only `renderJob`. */
const RENDER_APP = `import { renderJob } from "${MANIFEST.name}/providers/render";\nexport const render = renderJob;\n`;

/** The Render provider's identity. */
const RENDER_TEXT = "@bunnery/jobs:render";

/** An app taking only `sshSystemdRun`. */
const SSH_APP = `import { sshSystemdRun } from "${MANIFEST.name}/providers/ssh";\nexport const ssh = sshSystemdRun;\n`;

/** The SSH provider's identity. */
const SSH_TEXT = "@bunnery/jobs:ssh";

/** The local provider's identity: no part of an AWS provider. */
const LOCAL_TEXT = "@bunnery/jobs:local";

/** A message of the summon controller, which no provider needs to load. */
const CONTROLLER_TEXT = "A shared unit needs a platform that passes identity";

/** Text that only `lib/runner/bootstrap/container-entry.ts` carries. */
const ENTRY_TEXT = "Worker(";

/** Scratch space under `node_modules`, so dependencies resolve from it. */
const WORK = (() => {
  const base = join(ROOT, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  return appDir(mkdtempSync(join(base, "tree-shaking-")));
})();

afterAll(() => rmSync(WORK, { recursive: true, force: true }));

let apps = 0;

/** Makes `dir` an app's package scope, so an import never self-references the package; returns it. */
function appDir(dir: string): string {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "tree-shaking-app", private: true }),
  );
  return dir;
}

/** A copy of the package as published, with `sideEffects` replaced; returns the app directory beside it. */
function copyPackage(sideEffects: unknown): string {
  const dir = appDir(mkdtempSync(join(WORK, "copy-")));
  const target = join(dir, "node_modules", ...MANIFEST.name.split("/"));
  mkdirSync(target, { recursive: true });
  for (const entry of MANIFEST.files) {
    if (entry !== "dts" && existsSync(join(ROOT, entry))) {
      cpSync(join(ROOT, entry), join(target, entry), { recursive: true });
    }
  }
  const manifest: Record<string, unknown> = { ...MANIFEST, sideEffects };
  if (sideEffects === undefined) delete manifest.sideEffects;
  writeFileSync(join(target, "package.json"), JSON.stringify(manifest));
  return dir;
}

/** Bundles `code`, written in `dir`, minified for Bun (or a browser). */
async function bundle(
  dir: string,
  code: string,
  target: "bun" | "browser" = "bun",
): Promise<string> {
  const entry = join(dir, `app-${apps++}.ts`);
  writeFileSync(entry, code);
  const result = await Bun.build({
    entrypoints: [entry],
    target,
    format: "esm",
    minify: true,
    throw: false,
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  return (await Promise.all(result.outputs.map((o) => o.text()))).join("\n");
}

/** Whether `source` has a top-level statement that runs something at load. */
function runsAtLoad(source: string): boolean {
  return ts
    .createSourceFile("m.ts", source, ts.ScriptTarget.Latest)
    .statements.some(
      (statement) =>
        ts.isExpressionStatement(statement) ||
        ts.isIfStatement(statement) ||
        ts.isIterationStatement(statement, false) ||
        ts.isTryStatement(statement),
    );
}

describe("sideEffects", () => {
  it("lists exactly the modules that run at load", async () => {
    const found: string[] = [];
    for await (const file of new Glob("**/*.ts").scan(join(ROOT, "lib"))) {
      if (runsAtLoad(readFileSync(join(ROOT, "lib", file), "utf8"))) {
        found.push(`./lib/${file}`);
      }
    }
    expect(found.sort()).toEqual(EFFECTFUL);
    expect(MANIFEST.sideEffects).toEqual(EFFECTFUL);
  });

  it("negative control: the reader sees a statement that runs at load", () => {
    expect(runsAtLoad("start();")).toBe(true);
    expect(runsAtLoad("if (import.meta.main) start();")).toBe(true);
    expect(runsAtLoad("export const a = 1;\nexport function b() {}")).toBe(
      false,
    );
  });
});

describe("one export in a bundle", () => {
  it("weighs that export, not the package", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), APP);
    expect(code.length).toBeLessThanOrEqual(BOUND);
  });

  it("negative control: without sideEffects the bound fails", async () => {
    const code = await bundle(copyPackage(undefined), APP);
    expect(code.length).toBeGreaterThan(BOUND);
  });
});

describe("an entry imported for its effect", () => {
  it("survives", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), ENTRY_APP);
    expect(code).toContain(ENTRY_TEXT);
  });

  it("negative control: a plain false drops it", async () => {
    const code = await bundle(copyPackage(false), ENTRY_APP);
    expect(code).not.toContain(ENTRY_TEXT);
  });
});

describe("the live client in ./api/contract", () => {
  it("is left out of an app that imports a constant of the contract", async () => {
    const code = await bundle(
      copyPackage(MANIFEST.sideEffects),
      CONTRACT_APP,
      "browser",
    );
    expect(code).not.toContain(CLIENT_TEXT);
    expect(code.length).toBeLessThanOrEqual(CONTRACT_BOUND);
  });

  it("is carried by an app that imports it, without @bunnery/encryption", async () => {
    const code = await bundle(
      copyPackage(MANIFEST.sideEffects),
      CLIENT_APP,
      "browser",
    );
    expect(code).toContain(CLIENT_TEXT);
    expect(code).not.toContain(ENCRYPTION_TEXT);
    expect(code.length).toBeLessThanOrEqual(CLIENT_BOUND);
  });

  it("negative control: a statement planted at the client's load keeps it in the contract app", async () => {
    // Bun finds the live modules free of effects on its own (670 bytes with
    // no field at all), so the control is a planted effect, with no field.
    const dir = copyPackage(undefined);
    const client = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib/api/contract/live/client.ts",
    );
    writeFileSync(
      client,
      `${readFileSync(client, "utf8")}\n(globalThis as Record<string, unknown>).planted = LiveClient;\n`,
    );
    const code = await bundle(dir, CONTRACT_APP, "browser");
    expect(code).toContain(CLIENT_TEXT);
  });
});

describe("./providers/aws", () => {
  it("bundles ecsRunTask without another provider or the summon controller", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), ECS_APP);
    expect(code).toContain(ECS_TEXT);
    expect(code).toContain(SIGNER_TEXT);
    expect(code).not.toContain(LAMBDA_TEXT);
    expect(code).not.toContain(FLY_TEXT);
    expect(code).not.toContain(CLOUD_RUN_TEXT);
    expect(code).not.toContain(ACA_TEXT);
    expect(code).not.toContain(LOCAL_TEXT);
    expect(code).not.toContain(CONTROLLER_TEXT);
  });

  it("bundles lambdaInvoke without ECS, another provider or the summon controller", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), LAMBDA_APP);
    expect(code).toContain(LAMBDA_TEXT);
    expect(code).toContain(SIGNER_TEXT);
    expect(code).not.toContain(ECS_TEXT);
    expect(code).not.toContain(FLY_TEXT);
    expect(code).not.toContain(CLOUD_RUN_TEXT);
    expect(code).not.toContain(ACA_TEXT);
    expect(code).not.toContain(LOCAL_TEXT);
    expect(code).not.toContain(CONTROLLER_TEXT);
  });

  it("negative control: a Lambda provider that reaches ECS bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const lambda = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "providers",
      "aws",
      "lambda.ts",
    );
    writeFileSync(
      lambda,
      `${readFileSync(lambda, "utf8")}\nimport { ecsRunTask as planted } from "./ecs";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, LAMBDA_APP);
    expect(code).toContain(ECS_TEXT);
  });

  it("negative control: an ECS provider that reaches the local one bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const ecs = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "providers",
      "aws",
      "ecs.ts",
    );
    writeFileSync(
      ecs,
      `${readFileSync(ecs, "utf8")}\nimport { localCompute as planted } from "../local";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, ECS_APP);
    expect(code).toContain(LOCAL_TEXT);
  });
});

describe("./provider/auth", () => {
  it("bundles the signer without the credential chain", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), SIGNER_APP);
    expect(code).toContain(SIGNER_TEXT);
    expect(code).not.toContain(CHAIN_TEXT);
  });

  it("bundles the Google token helper without SigV4, the AWS chain or the Azure helper", async () => {
    const code = await bundle(
      copyPackage(MANIFEST.sideEffects),
      GOOGLE_TOKEN_APP,
    );
    expect(code).toContain(GOOGLE_TOKEN_TEXT);
    expect(code).not.toContain(SIGNER_TEXT);
    expect(code).not.toContain(CHAIN_TEXT);
    expect(code).not.toContain(AZURE_TOKEN_TEXT);
  });

  it("negative control: a Google helper that reaches the Azure one bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const google = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "provider",
      "auth",
      "google-token.ts",
    );
    writeFileSync(
      google,
      `${readFileSync(google, "utf8")}\nimport { resolveAzureToken as planted } from "./azure-token";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, GOOGLE_TOKEN_APP);
    expect(code).toContain(AZURE_TOKEN_TEXT);
  });

  // Bun drops the chain's module even without the field, since it does
  // nothing at load: the control plants what the check is for, the signer
  // reaching the chain.
  it("negative control: a signer that reaches the chain bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const signer = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "provider",
      "auth",
      "sigv4.ts",
    );
    writeFileSync(
      signer,
      `${readFileSync(signer, "utf8")}\nimport { resolveAwsCredentials as planted } from "./aws-credentials";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, SIGNER_APP);
    expect(code).toContain(CHAIN_TEXT);
  });
});

describe("./providers/fly", () => {
  it("bundles flyMachines without SigV4, an AWS provider or the summon controller", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), FLY_APP);
    expect(code).toContain(FLY_TEXT);
    expect(code).not.toContain(SIGNER_TEXT);
    expect(code).not.toContain(ECS_TEXT);
    expect(code).not.toContain(LAMBDA_TEXT);
    expect(code).not.toContain(CLOUD_RUN_TEXT);
    expect(code).not.toContain(ACA_TEXT);
    expect(code).not.toContain(LOCAL_TEXT);
    expect(code).not.toContain(CONTROLLER_TEXT);
  });

  it("negative control: a Fly provider that reaches the signer bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const fly = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "providers",
      "fly",
      "machines.ts",
    );
    writeFileSync(
      fly,
      `${readFileSync(fly, "utf8")}\nimport { signAwsRequest as planted } from "../../provider/auth/index";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, FLY_APP);
    expect(code).toContain(SIGNER_TEXT);
  });
});

describe("./gateway", () => {
  it("bundles createWorkerGateway without a compute provider, and wsListen without the gateway", async () => {
    const gateway = await bundle(
      copyPackage(MANIFEST.sideEffects),
      GATEWAY_APP,
    );
    expect(gateway).toContain(GATEWAY_TEXT);
    expect(gateway).not.toContain(ECS_TEXT);
    expect(gateway).not.toContain(LAMBDA_TEXT);
    expect(gateway).not.toContain(FLY_TEXT);
    expect(gateway).not.toContain(LOCAL_TEXT);
    const listen = await bundle(
      copyPackage(MANIFEST.sideEffects),
      WS_LISTEN_APP,
    );
    expect(listen).not.toContain(GATEWAY_TEXT);
  });

  it("negative control: a wsListen that reaches the gateway bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const listen = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "providers",
      "ws",
      "listen.ts",
    );
    writeFileSync(
      listen,
      `${readFileSync(listen, "utf8")}\nimport { createWorkerGateway as planted } from "../../gateway/index";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, WS_LISTEN_APP);
    expect(code).toContain(GATEWAY_TEXT);
  });
});

describe("./providers/google", () => {
  it("bundles cloudRunJob with the Google token helper, without SigV4, the Azure helper, another provider or the summon controller", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), CLOUD_RUN_APP);
    expect(code).toContain(CLOUD_RUN_TEXT);
    expect(code).not.toContain(CLOUD_RUN_POOL_TEXT);
    expect(code).toContain(GOOGLE_TOKEN_TEXT);
    expect(code).not.toContain(SIGNER_TEXT);
    expect(code).not.toContain(CHAIN_TEXT);
    expect(code).not.toContain(AZURE_TOKEN_TEXT);
    expect(code).not.toContain(ECS_TEXT);
    expect(code).not.toContain(LAMBDA_TEXT);
    expect(code).not.toContain(FLY_TEXT);
    expect(code).not.toContain(ACA_TEXT);
    expect(code).not.toContain(LOCAL_TEXT);
    expect(code).not.toContain(CONTROLLER_TEXT);
  });

  it("negative control: a Cloud Run provider that reaches the signer bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const cloudRun = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "providers",
      "google",
      "cloud-run-job.ts",
    );
    writeFileSync(
      cloudRun,
      `${readFileSync(cloudRun, "utf8")}\nimport { signAwsRequest as planted } from "../../provider/auth/index";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, CLOUD_RUN_APP);
    expect(code).toContain(SIGNER_TEXT);
  });
});

describe("./providers/google: cloudRunWorkerPool", () => {
  it("bundles cloudRunWorkerPool with the Google token helper, without cloudRunJob, SigV4, another provider or the summon controller", async () => {
    const code = await bundle(
      copyPackage(MANIFEST.sideEffects),
      CLOUD_RUN_POOL_APP,
    );
    expect(code).toContain(CLOUD_RUN_POOL_TEXT);
    expect(code).toContain(GOOGLE_TOKEN_TEXT);
    expect(code).not.toMatch(CLOUD_RUN_JOB_ONLY);
    expect(code).not.toContain(SIGNER_TEXT);
    expect(code).not.toContain(AZURE_TOKEN_TEXT);
    expect(code).not.toContain(ECS_TEXT);
    expect(code).not.toContain(FLY_TEXT);
    expect(code).not.toContain(ACA_TEXT);
    expect(code).not.toContain(CONTROLLER_TEXT);
  });

  it("negative control: a pool that reaches cloudRunJob bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const pool = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "providers",
      "google",
      "cloud-run-pool.ts",
    );
    writeFileSync(
      pool,
      `${readFileSync(pool, "utf8")}\nimport { cloudRunJob as planted } from "./cloud-run-job";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, CLOUD_RUN_POOL_APP);
    expect(code).toMatch(CLOUD_RUN_JOB_ONLY);
  });
});

describe("./providers/azure", () => {
  it("bundles acaJob with the Azure token helper, without SigV4, the Google helper, another provider or the summon controller", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), ACA_APP);
    expect(code).toContain(ACA_TEXT);
    expect(code).toContain(AZURE_TOKEN_TEXT);
    expect(code).not.toContain(SIGNER_TEXT);
    expect(code).not.toContain(CHAIN_TEXT);
    expect(code).not.toContain(GOOGLE_TOKEN_TEXT);
    expect(code).not.toContain(ECS_TEXT);
    expect(code).not.toContain(LAMBDA_TEXT);
    expect(code).not.toContain(FLY_TEXT);
    expect(code).not.toContain(CLOUD_RUN_TEXT);
    expect(code).not.toContain(LOCAL_TEXT);
    expect(code).not.toContain(CONTROLLER_TEXT);
  });

  it("negative control: a Container Apps provider that reaches the Google helper bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const aca = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "providers",
      "azure",
      "aca-job.ts",
    );
    writeFileSync(
      aca,
      `${readFileSync(aca, "utf8")}\nimport { resolveGoogleToken as planted } from "../../provider/auth/index";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, ACA_APP);
    expect(code).toContain(GOOGLE_TOKEN_TEXT);
  });
});

describe("./providers/render", () => {
  it("bundles renderJob without the signer, a token helper, another provider or the summon controller", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), RENDER_APP);
    expect(code).toContain(RENDER_TEXT);
    expect(code).not.toContain(SIGNER_TEXT);
    expect(code).not.toContain(CHAIN_TEXT);
    expect(code).not.toContain(GOOGLE_TOKEN_TEXT);
    expect(code).not.toContain(AZURE_TOKEN_TEXT);
    expect(code).not.toContain(ECS_TEXT);
    expect(code).not.toContain(LAMBDA_TEXT);
    expect(code).not.toContain(FLY_TEXT);
    expect(code).not.toContain(CLOUD_RUN_TEXT);
    expect(code).not.toContain(ACA_TEXT);
    expect(code).not.toContain(LOCAL_TEXT);
    expect(code).not.toContain(CONTROLLER_TEXT);
  });

  it("negative control: a Render provider that reaches the Azure helper bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const render = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "providers",
      "render",
      "job.ts",
    );
    writeFileSync(
      render,
      `${readFileSync(render, "utf8")}\nimport { resolveAzureToken as planted } from "../../provider/auth/index";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, RENDER_APP);
    expect(code).toContain(AZURE_TOKEN_TEXT);
  });
});

describe("./providers/ssh", () => {
  it("bundles sshSystemdRun without a token helper, another provider or the summon controller", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), SSH_APP);
    expect(code).toContain(SSH_TEXT);
    expect(code).not.toContain(SIGNER_TEXT);
    expect(code).not.toContain(CHAIN_TEXT);
    expect(code).not.toContain(GOOGLE_TOKEN_TEXT);
    expect(code).not.toContain(AZURE_TOKEN_TEXT);
    expect(code).not.toContain(ECS_TEXT);
    expect(code).not.toContain(LAMBDA_TEXT);
    expect(code).not.toContain(FLY_TEXT);
    expect(code).not.toContain(CLOUD_RUN_TEXT);
    expect(code).not.toContain(ACA_TEXT);
    expect(code).not.toContain(RENDER_TEXT);
    expect(code).not.toContain(LOCAL_TEXT);
    expect(code).not.toContain(CONTROLLER_TEXT);
  });

  it("no other provider bundles it", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), FLY_APP);
    expect(code).not.toContain(SSH_TEXT);
  });

  it("negative control: an SSH provider that reaches the signer bundles it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const ssh = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib",
      "providers",
      "ssh",
      "systemd-run.ts",
    );
    writeFileSync(
      ssh,
      `${readFileSync(ssh, "utf8")}\nimport { signAwsRequest as planted } from "../../provider/auth/index";\nconsole.log(planted);\n`,
    );
    const code = await bundle(dir, SSH_APP);
    expect(code).toContain(SIGNER_TEXT);
  });
});
