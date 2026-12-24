import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import mimePackage from "mime";
import { mime } from "../lib/index";
import { hasBody, lazyInstance } from "../lib/utils/lazyDeps";
import { isNodeReadableStream } from "../lib/utils/general";
import { Readable, Writable } from "node:stream";

/** The packages a fresh process has loaded after importing `entry`. */
async function packagesLoadedBy(entry: string): Promise<string[]> {
  const proc = Bun.spawn(
    [
      process.execPath,
      "-e",
      `await import(${JSON.stringify(entry)}); console.log(JSON.stringify(Object.keys(require.cache)));`,
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  const paths = JSON.parse(await new Response(proc.stdout).text()) as string[];
  await proc.exited;
  return [
    ...new Set(
      paths
        .filter((path) => path.includes("/node_modules/"))
        .map((path) => path.split("/node_modules/").at(-1)!.split("/")[0]),
    ),
  ];
}

describe("lazy dependencies", () => {
  it("importing the package loads none of the parsers a request may never need", async () => {
    const loaded = await packagesLoadedBy(
      new URL("../lib/index.ts", import.meta.url).pathname,
    );
    // Each is loaded on the first request that needs it: busboy for a
    // multipart body, file-type for a sniffed upload, tldts for
    // `req.subdomains`, mime for a type looked up by a name outside the
    // built-in table. parse-domain, which tldts replaced, is a
    // devDependency for the differential test alone. accepts and type-is (and their mime-types and
    // mime-db) are no longer dependencies: negotiation is built in, and
    // they are here so a stray import of the devDependencies is caught.
    for (const name of [
      "busboy",
      "file-type",
      "tldts",
      "tldts-core",
      "parse-domain",
      "mime",
      "accepts",
      "type-is",
      "mime-types",
      "mime-db",
      "negotiator",
    ]) {
      expect(loaded, name).not.toContain(name);
    }
    // The control: the import really was measured (the query parser is
    // loaded up front, since every request with a query string needs it).
    expect(loaded).toContain("picoquery");
  });

  it("req.subdomains loads tldts on its first read, and only then", async () => {
    const proc = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const { BunRouter } = await import(${JSON.stringify(new URL("../lib/BunRouter.ts", import.meta.url).pathname)});
const loaded = () => Object.keys(require.cache).some((path) => path.includes("/node_modules/tldts"));
const router = new BunRouter();
let before = true;
let subdomains = [];
router.get("/", (req, res) => { before = loaded(); subdomains = req.subdomains; res.end(); });
await router.fetch("http://api.staging.example.com/");
console.log(JSON.stringify({ before, after: loaded(), subdomains }));`,
      ],
      { stdout: "pipe", stderr: "inherit" },
    );
    const result = JSON.parse(await new Response(proc.stdout).text()) as {
      before: boolean;
      after: boolean;
      subdomains: string[];
    };
    await proc.exited;
    expect(result).toEqual({
      before: false,
      after: true,
      subdomains: ["api", "staging"],
    });
  });

  it("the exported mime answers as the mime package does", () => {
    expect(mime.getType("a.json")).toBe(mimePackage.getType("a.json"));
    expect(mime.getExtension("text/html")).toBe(
      mimePackage.getExtension("text/html"),
    );
    // Methods taken off it still work, as on the package's instance.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- detached on purpose: the proxy binds it
    const { getType } = mime;
    expect(getType("x.png")).toBe("image/png");
    expect(typeof mime.define).toBe("function");
  });

  it("a lazy instance loads its target on first use, once", () => {
    let loads = 0;
    const target = {
      value: 1,
      read(this: { value: number }) {
        return this.value;
      },
    };
    const lazy = lazyInstance(() => {
      loads++;
      return target;
    });
    expect(loads).toBe(0);
    expect(lazy.read()).toBe(1);
    lazy.value = 2;
    expect(target.value).toBe(2);
    expect(lazy.read()).toBe(2);
    expect("read" in lazy).toBe(true);
    expect(Object.keys(lazy)).toEqual(["value", "read"]);
    expect(loads).toBe(1);
  });

  it("hasBody is type-is's: a Transfer-Encoding or a numeric Content-Length", () => {
    const of = (headers: Record<string, string>) => hasBody({ headers });
    expect(of({})).toBe(false);
    expect(of({ "content-length": "0" })).toBe(true);
    expect(of({ "content-length": "12" })).toBe(true);
    expect(of({ "content-length": "x" })).toBe(false);
    expect(of({ "transfer-encoding": "chunked" })).toBe(true);
  });

  it("recognises node streams without loading node:stream", () => {
    expect(isNodeReadableStream(Readable.from(["a"]))).toBe(true);
    expect(isNodeReadableStream(new Writable())).toBe(false);
    expect(isNodeReadableStream(new ReadableStream())).toBe(false);
    expect(isNodeReadableStream({})).toBe(false);
  });
});

/** The lib directory, which every reached module is named relative to. */
const LIB = new URL("../lib/", import.meta.url).pathname;

/**
 * Every module `entry` reaches through static runtime imports (type-only
 * imports drop out): the package's own modules by their path under `lib/`,
 * anything else by its specifier. A `require()` made inside a function is not
 * a static import, which is what loading on first use relies on.
 */
function staticallyReached(entry: string): Set<string> {
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  const start = resolve(LIB, entry);
  const seen = new Set([start]);
  const reached = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.shift()!;
    reached.add(relative(LIB, file));
    for (const found of transpiler.scanImports(readFileSync(file, "utf8"))) {
      if (found.kind !== "import-statement") {
        continue;
      }
      if (!found.path.startsWith(".")) {
        reached.add(found.path);
        continue;
      }
      const base = resolve(dirname(file), found.path);
      const target = [`${base}.ts`, `${base}/index.ts`, base].find(
        (candidate) => candidate.endsWith(".ts") && existsSync(candidate),
      );
      if (target !== undefined && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return reached;
}

describe("what importing the package loads", () => {
  // Measured on Bun 1.5.0, compiled: node:events about 1.5 MB of resident
  // memory, node:fs/promises 0.8 MB beside node:fs, node:zlib 0.5 MB of heap.
  const OPTIONAL = [
    "node:events",
    "node:fs/promises",
    "node:zlib",
    "node:os",
    "node:stream",
    "serveStatic.ts",
    "compression.ts",
    "sse/writer.ts",
    "sse/response.ts",
    "docs/openapi.ts",
    "docs/asyncapi.ts",
    "docs/router.ts",
  ];

  it("the adapter reaches no optional area, and not the package root", () => {
    const reached = staticallyReached("BunHttpAdapter.ts");
    for (const name of [...OPTIONAL, "index.ts"]) {
      expect(reached, name).not.toContain(name);
    }
    // The control: the walk follows the adapter's own imports.
    expect(reached).toContain("BunRouter.ts");
    expect(reached).toContain("node:buffer");
  });

  it("the package root reaches none of the heavy built-ins or the document generators", () => {
    const reached = staticallyReached("index.ts");
    for (const name of [
      "node:events",
      "node:fs/promises",
      "node:zlib",
      "node:os",
      "node:stream",
      "docs/openapi.ts",
      "docs/asyncapi.ts",
      "docs/router.ts",
    ]) {
      expect(reached, name).not.toContain(name);
    }
    expect(reached).toContain("compression.ts");
  });

  it("the adapter's lifecycle events reach a listener added before or after listen", async () => {
    const adapter = new BunHttpAdapter(0);
    const seen: string[] = [];
    adapter.eventEmitter.on("listening", () => seen.push("listening"));
    await adapter.listen(0);
    const emitter = adapter.eventEmitter;
    // The same emitter on every read.
    expect(adapter.eventEmitter).toBe(emitter);
    adapter.eventEmitter.on("close", () => seen.push("close"));
    await adapter.close();
    expect(seen).toEqual(["listening", "close"]);
  });

  it("an adapter nobody listens to starts and stops without making its emitter", async () => {
    const adapter = new BunHttpAdapter(0);
    await adapter.listen(0);
    await adapter.close();
    // Made on this first read, empty: nothing was emitted into it.
    expect(adapter.eventEmitter.eventNames()).toEqual([]);
  });
});
