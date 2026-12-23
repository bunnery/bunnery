import { describe, expect, it } from "bun:test";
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
    // multipart body, file-type for a sniffed upload, parse-domain for
    // `req.subdomains`, mime for a type looked up by name.
    for (const name of ["busboy", "file-type", "parse-domain", "mime"]) {
      expect(loaded, name).not.toContain(name);
    }
    // The control: the import really was measured.
    expect(loaded).toContain("@routejs");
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
