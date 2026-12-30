import type * as Remote from "@bunnery/jobs/remote";
import type { BunPlugin } from "bun";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "bun:test";
import ts from "typescript";

/**
 * `@bunnery/jobs/remote` is browser-safe: an executor in a V8
 * isolate (Cloudflare Workers, Deno Deploy) bundles it with no driver, none
 * of @bunnery/common but its browser-safe envelope entry (the signing it moved
 * there, PR-P4), and no `node:*` or `bun:*` module. That includes the reference
 * executor (`executor/`), which the entry exports, and the schemas it
 * validates with. `host/` is the one place `node:crypto` is allowed, and nothing
 * the entry reaches imports it.
 */

const LIB = new URL("../../lib/", import.meta.url).pathname;
const REMOTE = join(LIB, "remote/");

/**
 * Every file the browser graph may resolve to at runtime: the protocol, the
 * schema builder it is written with, the contract constants and the error
 * types. Type-only imports (@bunnery/common's `StandardSchemaV1`, the contract's
 * types) are erased before resolution, so they never appear.
 */
const ALLOWED = new Set(
  [
    "remote/aead.ts",
    "remote/adapter.ts",
    "remote/constants.ts",
    "remote/json.ts",
    "remote/mac.ts",
    "remote/nonce.ts",
    "remote/signing.ts",
    "remote/schemas.ts",
    "remote/types.ts",
    "remote/executor/attempt.ts",
    "remote/executor/canary.ts",
    "remote/executor/dial.ts",
    "remote/executor/executor.ts",
    "remote/executor/http.ts",
    "remote/executor/session.ts",
    "remote/executor/sse.ts",
    "remote/executor/store.ts",
    "remote/executor/stream.ts",
    "remote/executor/types.ts",
    "remote/executor/upgrade.ts",
    "remote/protocol/binary.ts",
    "remote/protocol/datagram.ts",
    "remote/protocol/frame.ts",
    "remote/protocol/http-stream.ts",
    "remote/protocol/sequence.ts",
    "remote/protocol/session.ts",
    "remote/protocol/sse-session.ts",
    "api/schema/builder.ts",
    "api/schema/validate.ts",
    "api/schema/coerce.ts",
    "api/contract/constants.ts",
    "shared/errors.ts",
  ].map((file) => join(LIB, file)),
);

/**
 * Every module specifier a file names: static, `export … from`, type-only and
 * dynamic alike. TypeScript's own pre-processor reads them, so an example in
 * a JSDoc comment (`import { x } from "@bunnery/jobs/remote"`) is not taken
 * for an import, as a pattern over the text took it.
 */
function specifiersOf(source: string): string[] {
  const { importedFiles } = ts.preProcessFile(source, true, true);
  const found = new Set(importedFiles.map((file) => file.fileName));
  // `require(...)` is not an ES import; the pre-processor reads it only in JS.
  for (const match of source.matchAll(
    /^[^/*\n]*\brequire\s*\(\s*["']([^"']+)["']\s*\)/gm,
  )) {
    found.add(match[1]);
  }
  return [...found];
}

/** @bunnery/common's browser-safe envelope entries, the one package the graph may reach (PR-P4). */
const ENVELOPE_ENTRIES = [
  "@bunnery/common/envelope",
  "@bunnery/common/lib/envelope/mac",
  // @bunnery/contract's root: the JSON reader and the JSON types.
  "@bunnery/contract",
];

/** @bunnery/common's package directory. */
const COMMON = join(
  dirname(Bun.resolveSync("@bunnery/common/package.json", LIB)),
  "/",
);

/** @bunnery/contract's package directory, which @bunnery/common's envelope also reaches. */
const CONTRACT = join(
  dirname(Bun.resolveSync("@bunnery/contract/package.json", COMMON)),
  "/",
);

/**
 * A plugin that resolves only relative imports landing on {@link ALLOWED},
 * and @bunnery/common's envelope entries, recording each; inside @bunnery/common it
 * defers to Bun but refuses `node:*` and `bun`.
 */
function confine(resolved: string[]): BunPlugin {
  return {
    name: "confine-to-remote",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point-build") {
          return undefined;
        }
        if (
          args.importer.startsWith(COMMON) ||
          args.importer.startsWith(CONTRACT)
        ) {
          if (/^(?:node:|bun(?::|$))/.test(args.path)) {
            throw new Error(`the envelope's graph reaches ${args.path}`);
          }
          return undefined;
        }
        if (ENVELOPE_ENTRIES.includes(args.path)) {
          resolved.push(args.path);
          return { path: Bun.resolveSync(args.path, LIB) };
        }
        const target = join(args.resolveDir, `${args.path}.ts`);
        if (!args.path.startsWith(".") || !ALLOWED.has(target)) {
          throw new Error(`the remote graph reaches ${args.path}`);
        }
        resolved.push(target.slice(LIB.length));
        return { path: target };
      });
    },
  };
}

describe("the remote entry's import graph", () => {
  it("every browser-side file names only browser-safe modules, type imports included", async () => {
    const files = (await readdir(REMOTE)).filter((file) =>
      file.endsWith(".ts"),
    );
    expect(files.sort()).toEqual([
      "adapter.ts",
      "aead.ts",
      "constants.ts",
      "index.ts",
      "json.ts",
      "mac.ts",
      "nonce.ts",
      "schemas.ts",
      "signing.ts",
      "types.ts",
    ]);
    const allowed = new Set([
      "./adapter",
      "./constants",
      "./aead",
      "./json",
      "./mac",
      "./nonce",
      "./schemas",
      "./signing",
      "./types",
      "./executor/canary",
      "./executor/executor",
      "./executor/store",
      "./executor/types",
      "../api/schema/builder",
      "../api/contract/constants",
      "../api/contract/types",
      "../shared/errors",
      ...ENVELOPE_ENTRIES,
    ]);
    for (const file of files) {
      const source = await Bun.file(join(REMOTE, file)).text();
      for (const specifier of specifiersOf(source)) {
        expect({ file, specifier, allowed: allowed.has(specifier) }).toEqual({
          file,
          specifier,
          allowed: true,
        });
      }
    }
  });

  it("the executor's files name only browser-safe modules too", async () => {
    const dir = join(REMOTE, "executor/");
    const files = (await readdir(dir)).filter((file) => file.endsWith(".ts"));
    expect(files.sort()).toEqual([
      "attempt.ts",
      "canary.ts",
      "dial.ts",
      "executor.ts",
      "http.ts",
      "session.ts",
      "sse.ts",
      "store.ts",
      "stream.ts",
      "types.ts",
      "upgrade.ts",
    ]);
    const allowed = new Set([
      "./attempt",
      "./canary",
      "./dial",
      "./http",
      "./session",
      "./sse",
      "./store",
      "./stream",
      "./types",
      "./upgrade",
      "../constants",
      "../json",
      "../protocol/datagram",
      "../protocol/frame",
      "../protocol/http-stream",
      "../protocol/session",
      "../protocol/sse-session",
      "../mac",
      "../nonce",
      "../schemas",
      "../signing",
      "../types",
      "../../api/contract/constants",
      "../../api/contract/types",
      "../../shared/errors",
      "@bunnery/contract",
    ]);
    for (const file of files) {
      const source = await Bun.file(join(dir, file)).text();
      for (const specifier of specifiersOf(source)) {
        expect({ file, specifier, allowed: allowed.has(specifier) }).toEqual({
          file,
          specifier,
          allowed: true,
        });
      }
    }
  });

  it("host/ is where node:crypto lives, and the scan sees it (the control)", async () => {
    const source = await Bun.file(join(REMOTE, "host/mac.ts")).text();
    expect(specifiersOf(source)).toContain("node:crypto");
  });
});

describe("bundling for the browser", () => {
  it("bundles the entry and the schemas with every resolution allowed, and runs", async () => {
    const resolved: string[] = [];
    const result = await Bun.build({
      entrypoints: [join(REMOTE, "index.ts"), join(REMOTE, "schemas.ts")],
      target: "browser",
      format: "esm",
      splitting: false,
      plugins: [confine(resolved)],
    });
    expect(result.success).toBe(true);
    // The schemas pull the builder in, the entry the executor; nothing reaches host/.
    expect(new Set(resolved)).toContain("api/schema/builder.ts");
    expect(new Set(resolved)).toContain("remote/executor/executor.ts");
    expect([...resolved].some((path) => path.includes("host/"))).toBe(false);

    const entry = result.outputs.find((output) =>
      output.path.endsWith("index.js"),
    )!;
    const schemas = result.outputs.find((output) =>
      output.path.endsWith("schemas.js"),
    )!;
    const dir = await mkdtemp(join(tmpdir(), "bun-jobs-remote-"));
    try {
      for (const [output, name] of [
        [entry, "remote.mjs"],
        [schemas, "schemas.mjs"],
      ] as const) {
        const text = await output.text();
        expect(text).not.toMatch(/\b(?:require|import)\s*\(/);
        expect(text).not.toMatch(/from\s*["']/);
        expect(text).not.toContain("node:");
        await Bun.write(join(dir, name), text);
      }

      // The bundle signs and verifies on its own, with WebCrypto.
      const loaded = (await import(join(dir, "remote.mjs"))) as typeof Remote;
      expect(loaded.WORKER_PROTOCOL_VERSION).toBe(1);
      expect(loaded.REMOTE_HEADERS.signature).toBe("bun-jobs-signature");
      const header = await loaded.signEnvelope("{}", {
        direction: "request",
        secret: "k",
        now: 1_790_000_000_000,
      });
      expect(
        await loaded.verifyEnvelope("{}", header, {
          direction: "request",
          secret: "k",
          now: 1_790_000_000_000,
          nonces: loaded.createRemoteNonceCache(),
        }),
      ).toEqual({ ok: true, timestamp: 1_790_000_000, keyIndex: 0 });

      // The bundled executor answers a signed ping and a signed invoke.
      const secret = "k".repeat(32);
      const executor = loaded.createRemoteExecutor({
        secret,
        handlers: { double: (job) => (job.data as number) * 2 },
      });
      const ping = JSON.stringify({ v: 1, op: "ping", id: "p1" });
      const pong = await executor(
        new Request("http://executor/", {
          method: "POST",
          body: ping,
          headers: {
            "bun-jobs-signature": await loaded.signEnvelope(ping, {
              direction: "request",
              secret,
            }),
          },
        }),
      );
      expect(pong.status).toBe(200);
      const pongBody = await pong.text();
      expect(JSON.parse(pongBody)).toMatchObject({ op: "pong", id: "p1" });
      expect(
        await loaded.verifyEnvelope(
          pongBody,
          pong.headers.get("bun-jobs-signature"),
          { direction: "response", secret },
        ),
      ).toMatchObject({ ok: true });
      const invoke = JSON.stringify({
        v: 1,
        op: "invoke",
        id: "i1",
        now: 1,
        deadlineAt: 10_001,
        namespace: "ns",
        queue: "q",
        worker: { id: "w", key: "k" },
        jobs: [
          {
            id: "j",
            name: "double",
            data: 21,
            attempt: 1,
            idempotencyKey: "ns:q:j:1",
            fence: "t:1",
            delivery: 1,
          },
        ],
      });
      const result = await executor(
        new Request("http://executor/", {
          method: "POST",
          body: invoke,
          headers: {
            "bun-jobs-signature": await loaded.signEnvelope(invoke, {
              direction: "request",
              secret,
            }),
          },
        }),
      );
      expect(await result.json()).toMatchObject({
        outcomes: [{ job: "j", status: "completed", result: 42 }],
      });

      // And with a target in place of handlers: a value, so nothing new is bundled.
      const targeted = loaded.createRemoteExecutor({
        secret,
        target: { names: ["*"], run: (job) => (job.data as number) + 1 },
      });
      const viaTarget = await targeted(
        new Request("http://executor/", {
          method: "POST",
          body: invoke,
          headers: {
            "bun-jobs-signature": await loaded.signEnvelope(invoke, {
              direction: "request",
              secret,
            }),
          },
        }),
      );
      expect(await viaTarget.json()).toMatchObject({
        outcomes: [{ job: "j", status: "completed", result: 22 }],
      });

      const parsed = (await import(join(dir, "schemas.mjs"))) as {
        parseRemoteMessage: (value: unknown) => { ok: boolean };
      };
      expect(parsed.parseRemoteMessage({ op: "ack" }).ok).toBe(true);
      expect(parsed.parseRemoteMessage({ op: "nope" }).ok).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("the host's node:crypto MAC fails the same bundle (the control)", async () => {
    const failed = await Bun.build({
      entrypoints: [join(REMOTE, "host/mac.ts")],
      target: "browser",
      plugins: [confine([])],
      throw: false,
    });
    expect(failed.success).toBe(false);
  });

  it("so does the host's remoteExecutorTarget(), which the executor takes as a value and never imports (the control)", async () => {
    const failed = await Bun.build({
      entrypoints: [join(REMOTE, "host/target.ts")],
      target: "browser",
      plugins: [confine([])],
      throw: false,
    });
    expect(failed.success).toBe(false);
  });

  it("so does an entry that imports the drivers (the control)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bun-jobs-remote-"));
    try {
      const entry = join(dir, "entry.ts");
      // Relative, so it passes the plugin's first test and fails the second.
      const drivers = relative(dir, join(LIB, "drivers/index"));
      await Bun.write(entry, `export { MemoryDriver } from "${drivers}";\n`);
      const failed = await Bun.build({
        entrypoints: [entry],
        target: "browser",
        plugins: [confine([])],
        throw: false,
      });
      expect(failed.success).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
