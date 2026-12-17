/**
 * Files in a real browser: headless Chrome uploads a form through
 * `encryptedFetch()` to a served app that stores it on disk, and downloads one
 * back. What went over the socket is looked at on the server's side, with the
 * same form sent without encryption as the control.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH` overrides the
 * search).
 */
import { Buffer } from "node:buffer";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import {
  BunHttpAdapter,
  cors,
  handleMultipartAnyFiles,
  transformUploadOptions,
} from "@bunnery/common";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { encryptedRoute } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { pair } from "./helpers";

/** The first Chrome that exists, if any. */
const chromePath = [
  process.env.BUN_CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path) => path !== undefined && path !== "" && existsSync(path));

const keys = pair();
/** The most an upload here may have, on the server. */
const MAX_BYTES = 500_000;

/** What the page does, one function per check. */
const PAGE = `
import { createEncryptor, encryptedFetch } from "./lib/index.ts";
const encryptor = createEncryptor({ publicKeys: ${JSON.stringify(keys.publicKey)} });
const secureFetch = encryptedFetch(encryptor);
// The marker in the content, the file's name and a field. 200 kB: several records.
window.upload = async (path, encrypted) => {
  const form = new FormData();
  form.append("note", "marker-field");
  form.append("scan", new File([new Uint8Array(200_000), "marker-content"], "marker-naïme.png", { type: "image/x-marker" }));
  const response = await (encrypted ? secureFetch : fetch)(path, { method: "POST", body: form });
  return [response.status, response.encrypted ?? null, await response.json()];
};
window.bodies = async () => {
  const bytes = new Uint8Array(100_000);
  const bodies = {
    blob: new Blob([bytes], { type: "image/png" }), file: new File([bytes], "a.png", { type: "image/png" }),
    buffer: bytes.buffer, view: bytes.subarray(1), untyped: new Blob([bytes]),
    stream: new Blob([bytes]).stream(), request: undefined,
  };
  const seen = {};
  for (const [name, body] of Object.entries(bodies)) {
    const response = name === "request"
      ? await secureFetch(new Request("/api/size", { method: "POST", body: new Blob([bytes], { type: "image/png" }) }))
      : await secureFetch("/api/size", { method: "POST", body, duplex: "half" });
    seen[name] = await response.json();
  }
  return seen;
};
window.tooLarge = async (size, maxBytes) => {
  const form = new FormData();
  form.append("scan", new File([new Uint8Array(size)], "a.bin"));
  try {
    const response = await encryptedFetch(encryptor, { maxBytes })("/api/upload", { method: "POST", body: form });
    return [response.status, response.encrypted, (await response.json()).code];
  } catch (error) { return [error.name]; }
};
window.download = async (path, encrypted) => {
  const response = await (encrypted ? secureFetch : fetch)(path);
  const blob = await response.blob();
  // As a page uses it: a link or an image takes this address.
  const url = URL.createObjectURL(blob);
  const again = await (await fetch(url)).blob();
  const text = await again.text();
  return {
    type: blob.type, size: blob.size, again: again.type, end: text.slice(-14),
    name: response.headers.get("content-disposition"),
  };
};
document.title = "ready";
`;

describe.skipIf(chromePath === undefined)(
  `files in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    const folder = mkdtempSync(join(tmpdir(), "bunnery-encryption-files-e2e-"));
    const dest = join(folder, "uploads");
    const decryptor = createDecryptor({ keys: keys.privateKey });
    const adapter = new BunHttpAdapter();
    /** The same downloads on another origin, with and without the name exposed. */
    const elsewhere = new BunHttpAdapter();
    /** Every request and reply that carried a file, as it went over the socket. */
    const wire: string[] = [];
    let origin = "";
    let view: Bun.WebView | undefined;

    beforeAll(async () => {
      mkdirSync(dest);
      const entry = join(import.meta.dir, "..", "chrome-files-page.ts");
      const built = await Bun.build({
        entrypoints: [entry],
        files: { [entry]: PAGE },
        target: "browser",
        minify: true,
      });
      const script = await built.outputs[0].text();
      adapter.get("/page.js", (_req, res) => {
        res.type("text/javascript").send(script);
      });
      adapter.get("/", (_req, res) => {
        res
          .type("html")
          .send(
            '<!doctype html><meta charset="utf-8"><title>loading</title><script type="module" src="/page.js"></script>',
          );
      });
      adapter.use((req, res, next) => {
        if (req.method === "POST")
          wire.push(
            `${JSON.stringify([...req.headersObj])} ${req.buffer?.toString("latin1") ?? ""}`,
          );
        next();
      });
      adapter.use("/api", encryptedRoute(decryptor, { maxBytes: MAX_BYTES }));
      const options = transformUploadOptions({
        storageType: "disk",
        dest,
        defParamCharset: "utf8",
      });
      const file = Buffer.concat([
        Buffer.alloc(200_000),
        Buffer.from("marker-content"),
      ]);
      for (const prefix of ["/api", "/plain"]) {
        adapter.post(`${prefix}/upload`, async (req, res) => {
          const { body, files } = await handleMultipartAnyFiles(req, options);
          res.json([
            body,
            files.map((f) => [f.originalFilename, f.mimetype, f.size]),
          ]);
        });
        adapter.post(`${prefix}/size`, (req, res) => {
          res.json([req.getHeader("Content-Type"), req.buffer?.length]);
        });
      }
      elsewhere.use("/shown", cors({ exposedHeaders: "Content-Disposition" }));
      elsewhere.use("/hidden", cors());
      for (const [app, prefix, encrypted] of [
        [adapter, "/api", false],
        [adapter, "/plain", false],
        [elsewhere, "/shown", true],
        [elsewhere, "/hidden", true],
      ] as const) {
        if (encrypted) app.use(prefix, encryptedRoute(decryptor));
        app.get(`${prefix}/file`, (_req, res) => {
          res.setHeader(
            "Content-Disposition",
            'attachment; filename="report.pdf"',
          );
          res.type("application/pdf").send(file);
        });
      }
      await elsewhere.listen(0);
      origin = `http://localhost:${new URL(await elsewhere.getListenAddress()).port}`;
      await adapter.listen(0);
      const { port } = new URL(await adapter.getListenAddress());
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath,
          argv: ["--use-gl=disabled"],
        },
        dataStore: { directory: join(folder, "profile") },
      });
      await view.navigate(`http://localhost:${port}/`);
      const deadline = Date.now() + 20_000;
      while ((await view.evaluate("document.title")) !== "ready") {
        if (Date.now() > deadline) throw new Error("the page never loaded");
        await Bun.sleep(25);
      }
    }, 60_000);

    // Closing Chrome can outlast bun:test's 5 s default on a loaded machine.
    afterAll(async () => {
      view?.close();
      await adapter.close();
      await elsewhere.close();
      rmSync(folder, { recursive: true, force: true });
    }, 30_000);

    /** What one of the page's functions answers. */
    const run = async (name: string, ...given: unknown[]): Promise<unknown> =>
      JSON.parse(
        await view!.evaluate<string>(
          `window.${name}(...${JSON.stringify(given)}).then(JSON.stringify, (error) => JSON.stringify(String(error)))`,
        ),
      ) as unknown;

    /** Which of the form's secrets can be read in what was sent since `from`. */
    const readable = (from: number): string[] =>
      ["marker-field", "marker-content", "marker-na", "x-marker"].filter(
        (secret) => wire.slice(from).join("\n").includes(secret),
      );

    it("uploads a form that nobody on the way can read, stored as ever", async () => {
      const stored = [
        { note: "marker-field" },
        [["marker-naïme.png", "image/x-marker", 200_014]],
      ];
      let from = wire.length;
      expect(await run("upload", "/api/upload", true)).toEqual([
        200,
        true,
        stored,
      ]);
      expect(wire.length).toBe(from + 1);
      expect(wire[from].length).toBeGreaterThan(200_000);
      expect(readable(from)).toEqual([]);
      const [name] = readdirSync(dest);
      expect(readFileSync(join(dest, name)).toString("latin1")).toEndWith(
        "marker-content",
      );
      // Control: without encryption, all of it is there to be read.
      from = wire.length;
      expect(await run("upload", "/plain/upload", false)).toEqual([
        200,
        null,
        stored,
      ]);
      expect(readable(from)).toHaveLength(4);
    }, 30_000);

    it("sends every other kind of body, with its type", async () => {
      expect(await run("bodies")).toEqual({
        blob: ["image/png", 100_000],
        file: ["image/png", 100_000],
        buffer: [null, 100_000],
        view: [null, 99_999],
        untyped: [null, 100_000],
        stream: [null, 100_000],
        request: ["image/png", 100_000],
      });
    }, 30_000);

    it("refuses a form that is too large, before it is sent or after", async () => {
      const from = wire.length;
      expect(await run("tooLarge", MAX_BYTES, MAX_BYTES)).toEqual([
        "RangeError",
      ]);
      expect(wire.length).toBe(from);
      expect(await run("tooLarge", MAX_BYTES, 2 * MAX_BYTES)).toEqual([
        413,
        false,
        "TOO_LARGE",
      ]);
    }, 30_000);

    it("downloads a file with its type and name, ready to use", async () => {
      const file = {
        type: "application/pdf",
        size: 200_014,
        again: "application/pdf",
        end: "marker-content",
        name: 'attachment; filename="report.pdf"',
      };
      expect(await run("download", "/api/file", true)).toEqual(file);
      expect(await run("download", "/plain/file", false)).toEqual(file);
      // From another origin the name is a header like any other.
      expect(await run("download", `${origin}/shown/file`, true)).toEqual(file);
      expect(await run("download", `${origin}/hidden/file`, true)).toEqual({
        ...file,
        name: null,
      });
    }, 30_000);
  },
);
