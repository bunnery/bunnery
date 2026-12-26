// scripts/executors.ts over a fixture tree of manifests, with the machine
// replaced: which tools exist, what their version commands print, and what
// each language's conformance run exits with.
import type { ExecutorsHost } from "../executors";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import { loadManifests, parseArgs, runExecutors } from "../executors";

const root = mkdtempSync(join(tmpdir(), "executors-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** Writes a fixture `executors/` with these languages and their tools; `images` gives some a docker form. */
function tree(
  name: string,
  languages: Record<string, string[]>,
  images: Record<string, string> = {},
): string {
  const dir = join(root, name);
  for (const [lang, tools] of Object.entries(languages)) {
    mkdirSync(join(dir, lang), { recursive: true });
    writeFileSync(
      join(dir, lang, "executor.json"),
      JSON.stringify({
        lang,
        tools: tools.map((tool) => ({
          name: tool,
          version: [tool, "--version"],
        })),
        build: [],
        run: [tools[0] ?? lang],
        bindings: ["http", "http-stream"],
        ...(images[lang] === undefined
          ? {}
          : { docker: { image: images[lang], build: [], run: [lang] } }),
      }),
    );
  }
  // A folder without a manifest is not a language.
  mkdirSync(join(dir, "notes"), { recursive: true });
  return dir;
}

/** A host where `found` are on PATH and each language exits with `exits[lang]` (0 by default). */
function host(
  dir: string,
  found: string[],
  exits: Record<string, number> = {},
): ExecutorsHost & { lines: string[]; ran: string[] } {
  const lines: string[] = [];
  const ran: string[] = [];
  return {
    dir,
    lines,
    ran,
    which: (name) => (found.includes(name) ? `/fake/bin/${name}` : null),
    capture: async (command) => ({ code: 0, out: `${command[0]} 9.9.9\nmore` }),
    runLanguage: async (lang) => {
      ran.push(lang);
      return exits[lang] ?? 0;
    },
    print: (line) => lines.push(line),
  };
}

const DIR = tree("three", {
  node: ["node"],
  rust: ["cargo", "rustc"],
  go: ["go"],
});

describe("parseArgs", () => {
  it("reads --list, --only and --require, repeated, comma lists and = forms", () => {
    expect(
      parseArgs([
        "--list",
        "--only",
        "rust,go",
        "--only=node",
        "--require",
        "all",
      ]),
    ).toEqual({ list: true, only: ["rust", "go", "node"], require: ["all"] });
  });

  it("refuses an unknown argument and a flag without a language", () => {
    expect(() => parseArgs(["--lint"])).toThrow(/Unknown argument "--lint"/);
    expect(() => parseArgs(["--only"])).toThrow(/--only needs a language/);
    expect(() => parseArgs(["--require", "--list"])).toThrow(
      /--require needs a language/,
    );
  });
});

describe("loadManifests", () => {
  it("lists each folder with an executor.json, sorted", () => {
    expect(loadManifests(DIR).map((manifest) => manifest.lang)).toEqual([
      "go",
      "node",
      "rust",
    ]);
    expect(loadManifests(join(root, "absent"))).toEqual([]);
  });

  it("refuses a manifest whose lang is not its folder", () => {
    const dir = tree("misnamed", { ruby: ["ruby"] });
    writeFileSync(
      join(dir, "ruby", "executor.json"),
      JSON.stringify({
        lang: "python",
        tools: [],
        build: [],
        run: [],
        bindings: [],
      }),
    );
    expect(() => loadManifests(dir)).toThrow(/names lang "python"/);
  });
});

describe("runExecutors", () => {
  it("runs every language whose tools are found and skips the rest visibly", async () => {
    const machine = host(DIR, ["node", "cargo"]);
    expect(await runExecutors([], machine)).toBe(0);
    expect(machine.ran).toEqual(["node"]);
    expect(machine.lines).toContain("SKIP go: go not found");
    expect(machine.lines).toContain("SKIP rust: rustc not found");
    expect(machine.lines).toContain("node: pass");
  });

  it("fails a missing tool only under --require", async () => {
    const required = host(DIR, ["node"]);
    expect(await runExecutors(["--require", "go"], required)).toBe(1);
    expect(required.lines).toContain("go: skipped (go not found), required");
    expect(required.ran).toEqual(["node"]);
    const all = host(DIR, ["node", "go"]);
    expect(await runExecutors(["--require", "all"], all)).toBe(1);
    const met = host(DIR, ["node", "go", "cargo", "rustc"]);
    expect(await runExecutors(["--require", "all"], met)).toBe(0);
    expect(met.ran).toEqual(["go", "node", "rust"]);
  });

  it("--only chooses the languages", async () => {
    const machine = host(DIR, ["node", "go", "cargo", "rustc"]);
    expect(await runExecutors(["--only", "rust"], machine)).toBe(0);
    expect(machine.ran).toEqual(["rust"]);
  });

  it("returns the worst exit and names each language's result", async () => {
    const machine = host(DIR, ["node", "go"], { go: 1 });
    expect(await runExecutors([], machine)).toBe(1);
    expect(machine.lines).toContain("go: fail (exit 1)");
    expect(machine.lines).toContain("node: pass");
  });

  it("refuses a language executors/ does not hold, and a bad argument", async () => {
    const machine = host(DIR, ["node"]);
    expect(await runExecutors(["--only", "cobol"], machine)).toBe(2);
    expect(machine.lines[0]).toBe(
      "No executor for cobol: executors/ holds go, node, rust",
    );
    expect(machine.ran).toEqual([]);
    expect(await runExecutors(["--frobnicate"], host(DIR, []))).toBe(2);
  });

  it("--list names each tool, found with its version or not found, and runs nothing", async () => {
    const machine = host(DIR, ["cargo"]);
    expect(await runExecutors(["--list"], machine)).toBe(0);
    expect(machine.ran).toEqual([]);
    expect(machine.lines).toEqual([
      "go (http, http-stream)",
      "  go: not found",
      "node (http, http-stream)",
      "  node: not found",
      "rust (http, http-stream)",
      "  cargo: cargo 9.9.9",
      "  rustc: not found",
    ]);
  });
});

describe("the docker form", () => {
  const DOCKERED = tree(
    "dockered",
    { go: ["go"], node: ["node"], swift: ["swiftc"] },
    { go: "golang:1.27", swift: "swift:6.1" },
  );

  it("runs a language whose tool is missing in its image when docker is found", async () => {
    const machine = host(DOCKERED, ["docker", "node"]);
    expect(await runExecutors(["--require", "all"], machine)).toBe(0);
    expect(machine.ran).toEqual(["go", "node", "swift"]);
    expect(machine.lines).toContain("RUN go in docker (golang:1.27)");
    expect(machine.lines).toContain("RUN node");
    expect(machine.lines).toContain("go in docker (golang:1.27): pass");
  });

  it("prefers the host's tool to the image", async () => {
    const machine = host(DOCKERED, ["docker", "go", "node", "swiftc"]);
    expect(await runExecutors([], machine)).toBe(0);
    expect(machine.lines).toContain("RUN go");
    expect(machine.lines.some((line) => line.includes("in docker"))).toBe(
      false,
    );
  });

  it("without docker, skips with 'not found and no docker', failing only under --require", async () => {
    const machine = host(DOCKERED, ["node"]);
    expect(await runExecutors([], machine)).toBe(0);
    expect(machine.ran).toEqual(["node"]);
    expect(machine.lines).toContain("SKIP go: go not found and no docker");
    expect(machine.lines).toContain(
      "SKIP swift: swiftc not found and no docker",
    );
    expect(await runExecutors(["--require", "go"], host(DOCKERED, []))).toBe(1);
  });

  it("a manifest without an image skips with 'not found' even with docker", async () => {
    const machine = host(DOCKERED, ["docker"]);
    await runExecutors(["--only", "node"], machine);
    expect(machine.lines).toContain("SKIP node: node not found");
  });

  it("--list names the image and whether docker is found", async () => {
    const machine = host(DOCKERED, ["node"]);
    await runExecutors(["--list", "--only", "go"], machine);
    expect(machine.lines).toContain(
      "  docker: golang:1.27, used when a tool is not found (docker not found)",
    );
  });
});
