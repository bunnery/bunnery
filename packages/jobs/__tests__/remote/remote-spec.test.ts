/**
 * The remote protocol's published documents (`docs/remote/`) stay what the
 * code says: `openapi.json`, and PROTOCOL.md's transcripts and Appendix V,
 * are what `scripts/generate-remote-spec.ts` writes now. A stale copy, or a
 * PROTOCOL.md without its generated blocks, fails `--check`.
 */

import { afterAll, describe, expect, it } from "bun:test";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  REMOTE_OPS,
  REMOTE_PROBLEM_CODES,
  WORKER_PROTOCOL_FEATURES,
} from "../../lib/remote/constants";
import {
  REMOTE_REQUEST_SCHEMAS,
  REMOTE_RESPONSE_SCHEMAS,
} from "../../lib/remote/schemas";

const PACKAGE = new URL("../../", import.meta.url).pathname;
const SCRIPT = join(PACKAGE, "scripts/generate-remote-spec.ts");
const DOCS = join(PACKAGE, "docs/remote");

/** Runs the generator's `--check`, on the package's docs or a copy. */
function check(dir?: string): { code: number; stderr: string } {
  const run = Bun.spawnSync({
    cmd: [
      process.execPath,
      SCRIPT,
      "--check",
      ...(dir === undefined ? [] : ["--dir", dir]),
    ],
    cwd: PACKAGE,
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: run.exitCode, stderr: run.stderr.toString() };
}

const copies: string[] = [];
/** A copy of `docs/remote/` to tamper with. */
function copy(): string {
  const dir = mkdtempSync(join(tmpdir(), "remote-spec-"));
  copies.push(dir);
  cpSync(DOCS, dir, { recursive: true });
  return dir;
}

afterAll(() => {
  for (const dir of copies) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("the remote protocol's published documents", () => {
  it("are what the generator writes now", () => {
    const result = check();
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
  }, 30_000);

  it("the control: a changed openapi.json is stale", () => {
    const dir = copy();
    const path = join(dir, "openapi.json");
    const document = JSON.parse(readFileSync(path, "utf8"));
    document.info.version = "2";
    writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`);
    const result = check(dir);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("openapi.json is stale");
  }, 30_000);

  it("the control: a transcript edited by hand is stale", () => {
    const dir = copy();
    const path = join(dir, "PROTOCOL.md");
    const text = readFileSync(path, "utf8");
    const edited = text.replace('"width":640', '"width":641');
    expect(edited).not.toBe(text);
    writeFileSync(path, edited);
    const result = check(dir);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("PROTOCOL.md is stale");
  }, 30_000);

  it("the control: a vector edited by hand is stale", () => {
    const dir = copy();
    const path = join(dir, "PROTOCOL.md");
    const text = readFileSync(path, "utf8");
    const at = text.indexOf("<!-- BEGIN generated: vectors -->");
    const header = text.indexOf("header:    t=", at);
    expect(header).toBeGreaterThan(at);
    const digit = header + "header:    t=1790000000,v1=".length;
    const edited = `${text.slice(0, digit)}${text[digit] === "0" ? "1" : "0"}${text.slice(digit + 1)}`;
    writeFileSync(path, edited);
    expect(check(dir).code).toBe(1);
  }, 30_000);

  it("the control: PROTOCOL.md without its generated blocks fails", () => {
    const dir = copy();
    const path = join(dir, "PROTOCOL.md");
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace("<!-- END generated: vectors -->", ""),
    );
    const result = check(dir);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('no "vectors" block');
  }, 30_000);
});

describe("openapi.json", () => {
  const document = JSON.parse(
    readFileSync(join(DOCS, "openapi.json"), "utf8"),
  ) as {
    openapi: string;
    paths: Record<string, Record<string, unknown>>;
    components: { schemas: Record<string, unknown> };
    "x-bun-jobs-ops": string[];
    "x-bun-jobs-features": string[];
    "x-bun-jobs-problem-codes": string[];
  };

  it("is OpenAPI 3.1 with the executor's paths", () => {
    expect(document.openapi).toBe("3.1.0");
    expect(Object.keys(document.paths).sort()).toEqual([
      "/",
      "/healthz",
      "/readyz",
    ]);
    expect(Object.keys(document.paths["/"]!).sort()).toEqual(["get", "post"]);
  });

  it("names every wire string the code defines", () => {
    expect(document["x-bun-jobs-ops"]).toEqual([...REMOTE_OPS]);
    expect(document["x-bun-jobs-features"]).toEqual([
      ...WORKER_PROTOCOL_FEATURES,
    ]);
    expect(document["x-bun-jobs-problem-codes"]).toEqual([
      ...REMOTE_PROBLEM_CODES,
    ]);
  });

  it("has a schema for every request and answer, and every $ref resolves", () => {
    const names = Object.keys(document.components.schemas);
    const requests = Object.keys(REMOTE_REQUEST_SCHEMAS);
    const answers = Object.keys(REMOTE_RESPONSE_SCHEMAS);
    expect(requests.length + answers.length).toBe(11);
    const refs = [
      ...JSON.stringify(document).matchAll(
        /"\$ref":"#\/components\/schemas\/([^"]+)"/g,
      ),
    ].map((match) => match[1]!);
    expect(refs.length).toBeGreaterThan(requests.length + answers.length);
    for (const ref of refs) {
      expect(names, ref).toContain(ref);
    }
    const post = JSON.stringify(document.paths["/"]!.post);
    for (const name of [
      "InvokeEnvelope",
      "CancelEnvelope",
      "PingEnvelope",
      "HealthEnvelope",
      "StatusEnvelope",
      "InvokeResultEnvelope",
      "CancelResultEnvelope",
      "PongEnvelope",
      "HealthResultEnvelope",
      "StatusResultEnvelope",
    ]) {
      expect(post, name).toContain(`#/components/schemas/${name}"`);
    }
  });
});
