/**
 * `encryptedFetch()`, and `encryptRoutes()` over it, in a real browser: headless Chrome sends whole requests
 * to a real server with `encryptedRoute()`, over its own WebCrypto, `fetch`
 * and streams, and reads the replies. What went over the socket is checked
 * on the server's side.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH` overrides the
 * search).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunHttpAdapter, cors } from "@bunnery/common";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { encryptedRoute, memoryReplayStore, publicKeys } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { pair } from "./helpers";
import { QUERIES } from "./httpHelpers";

/** The first Chrome that exists, if any. */
const chromePath = [
  process.env.BUN_CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path) => path !== undefined && path !== "" && existsSync(path));

/** What the page does, one function per check. */
const PAGE = `
import { createClient } from "@bunnery/client";
import { createEncryptor, encryptedFetch } from "./lib/index.ts";
import { encryptRoutes } from "./lib/client.ts";
const secureFetch = encryptedFetch(createEncryptor({
  publicKeys: async () => (await (await fetch("/keys")).json()).publicKeys,
}));
const read = async (response) => ({
  status: response.status, encrypted: response.encrypted,
  type: response.headers.get("content-type"), text: await response.text(),
});
window.post = async () => read(await secureFetch("/api/echo?q=1", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ card: "marker-4242" }),
}));
window.get = async () => read(await secureFetch("/api/me"));
window.upload = async () => {
  const form = new FormData();
  form.append("title", "marker-title");
  form.append("file", new File([new Uint8Array(150_000)], "a.bin"));
  return read(await secureFetch("/api/upload", { method: "POST", body: form }));
};
// The same routes through @bunnery/client, with a retry of the first call.
window.client = async () => {
  let calls = 0;
  const api = createClient({
    baseUrl: "/api",
    retry: { baseMs: 1, methods: ["POST", "GET"] },
    fetch: (request) => ++calls === 1 ? Promise.reject(new TypeError("offline")) : fetch(request),
    middleware: [encryptRoutes(createEncryptor({
      publicKeys: async () => (await (await fetch("/keys")).json()).publicKeys,
    }), { routes: ["POST /echo", "GET /me", "POST /upload"] })],
  });
  const posted = await api.post("/echo", { query: { q: 1 }, body: { card: "marker-4242" } });
  const got = await api.get("/me");
  const uploaded = await api.post("/upload", {
    body: { title: "marker-title" }, files: { file: new File([new Uint8Array(150_000)], "a.bin") },
  });
  return [calls, ...[posted, got, uploaded].map(({ data, response }) => [data, response.encrypted])];
};
window.stream = async () => {
  const response = await secureFetch("/api/lines");
  const decoder = new TextDecoder();
  const chunks = [];
  for await (const chunk of response.body) {
    chunks.push(decoder.decode(chunk));
    if (chunks.length === 1) await fetch("/more", { method: "POST" });
  }
  return chunks;
};
window.failed = async () => read(await secureFetch("/api/boom"));
window.plain = async () => {
  try { await secureFetch("/plain"); return "answered"; }
  catch (error) { return error.name; }
};
window.aborted = async () => {
  const aborting = new AbortController();
  const response = await secureFetch("/api/forever", { signal: aborting.signal });
  const reader = response.body.getReader();
  await reader.read();
  aborting.abort();
  try { for (;;) if ((await reader.read()).done) return "ended"; }
  catch (error) { return error.name; }
};
window.bodiless = async (origin, tampered) => {
  const call = tampered === undefined ? secureFetch : encryptedFetch(createEncryptor({
    publicKeys: async () => (await (await fetch("/keys")).json()).publicKeys,
  }), { fetch: (request) => fetch(tampered, { method: request.method }) });
  const results = [];
  for (const [path, method] of [["/api/none", "GET"], ["/api/none", "DELETE"], ["/api/me", "HEAD"]]) {
    try {
      const { status, encrypted, ok } = await call(origin + path, { method });
      results.push([status, encrypted, ok]);
    } catch (error) { results.push(error.name); }
  }
  return results;
};
// Each address as a text, a URL and a Request; relative where it can be.
window.queries = async (queries) => {
  const wrong = [];
  for (const query of queries) {
    const address = "/api/query" + query;
    const { href, search } = new URL(address, location.href);
    for (const input of [address, new URL(href), new Request(address)]) {
      const response = await secureFetch(input);
      const seen = response.ok ? await response.json() : response.status;
      if ((seen === "?" ? "" : seen) !== search) wrong.push([query, seen, search]);
    }
  }
  return wrong;
};
window.referer = async (init) => (await secureFetch("/api/referer", init)).json();
// Every field a Request has, read from what the page asked for and from what is sent.
window.fields = async () => {
  const aborting = new AbortController();
  const init = {
    method: "POST", body: "x", mode: "same-origin", credentials: "omit", cache: "no-cache",
    redirect: "manual", referrer: "/elsewhere", referrerPolicy: "origin", keepalive: true,
    signal: aborting.signal, priority: "high",
  };
  const differ = {};
  for (const given of [init, {}, { referrer: "", mode: "cors" }, { referrerPolicy: "no-referrer" }]) {
    let sent;
    await encryptedFetch(createEncryptor({
      publicKeys: async () => (await (await fetch("/keys")).json()).publicKeys,
    }), { fetch: async (request) => { sent = request; return new Response("", { status: 500 }); } })("/api/me", given);
    const asked = new Request("/api/me", given);
    for (const name in Request.prototype) {
      if (typeof asked[name] === "function") continue;
      const same = typeof asked[name] === "object" || asked[name] === sent[name];
      (differ[name] ??= []).push(same);
    }
    if (given === init) {
      aborting.abort();
      differ.aborted = [sent.signal.aborted];
    }
  }
  return differ;
};
window.integrity = async () => {
  try { await secureFetch("/api/me", { integrity: "sha256-AAAA" }); return "answered"; }
  catch (error) { return error.message; }
};
document.title = "ready";
`;

describe.skipIf(chromePath === undefined)(
  `encryptedFetch() in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    const keys = pair();
    const decryptor = createDecryptor({ keys: keys.privateKey });
    const adapter = new BunHttpAdapter();
    /** The same API on another origin: another port is one. */
    const elsewhere = new BunHttpAdapter();
    let origin = "";
    /** Every request's body and encryption header, as they came. */
    const arrived: string[] = [];
    const more = Promise.withResolvers<undefined>();
    let view: Bun.WebView | undefined;
    let profile: string | undefined;

    beforeAll(async () => {
      const entry = join(import.meta.dir, "..", "chrome-fetch-page.ts");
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
            '<!doctype html><title>loading</title><script type="module" src="/page.js"></script>',
          );
      });
      adapter.get("/keys", publicKeys(decryptor));
      adapter.get("/plain", (_req, res) => {
        res.send("plain");
      });
      adapter.post("/more", (_req, res) => {
        more.resolve(undefined);
        res.send("ok");
      });
      adapter.use("/api", (req, _res, next) => {
        arrived.push(
          `${req.getHeader("x-bunnery-encryption") ?? ""} ${req.buffer?.toString("latin1") ?? ""}`,
        );
        next();
      });
      adapter.use(
        "/api",
        encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
      );
      adapter.post("/api/echo", (req, res) => {
        res.json({ body: req.body, q: req.query.q });
      });
      adapter.get("/api/me", (_req, res) => {
        res.send("you");
      });
      adapter.post("/api/upload", async (req, res) => {
        const { fields, files } = await req.getMultiParts({});
        res.json([fields, ...[...files.keys()].map((f) => f.file.length)]);
      });
      adapter.get("/api/lines", async (_req, res) => {
        res.type("application/x-ndjson");
        res.write("1\n");
        await more.promise;
        void res.end("2\n");
      });
      adapter.get("/api/forever", (_req, res) => {
        res.write("x");
      });
      adapter.get("/api/boom", () => {
        throw new Error("boom");
      });
      adapter.get("/api/query", (req, res) => {
        res.json(req.search);
      });
      adapter.get("/api/referer", (req, res) => {
        res.json(req.getHeader("referer"));
      });
      elsewhere.use(cors());
      elsewhere.use("/api", encryptedRoute(decryptor));
      for (const app of [adapter, elsewhere]) {
        app.get("/api/none", (_req, res) => {
          void res.status(204).end();
        });
        app.delete("/api/none", (_req, res) => {
          void res.status(204).end();
        });
      }
      elsewhere.get("/api/me", (_req, res) => {
        res.send("you");
      });
      // What somebody in between answers: a 204, or nothing to a HEAD.
      elsewhere.all("/forged", (req, res) => {
        void res.status(req.method === "HEAD" ? 200 : 204).end();
      });
      await elsewhere.listen(0);
      const other = new URL(await elsewhere.getListenAddress());
      origin = `http://localhost:${other.port}`;
      await adapter.listen(0);
      const { port } = new URL(await adapter.getListenAddress());
      profile = mkdtempSync(join(tmpdir(), "bunnery-encryption-e2e-"));
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath,
          argv: ["--use-gl=disabled"],
        },
        dataStore: { directory: profile },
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
      if (profile !== undefined)
        rmSync(profile, { recursive: true, force: true });
    }, 30_000);

    /** What one of the page's functions answers. */
    const run = async (name: string, ...given: unknown[]): Promise<unknown> =>
      JSON.parse(
        await view!.evaluate<string>(
          `window.${name}(...${JSON.stringify(given)}).then(JSON.stringify, String)`,
        ),
      ) as unknown;

    it("sends and reads JSON, a GET and an upload, and nothing readable arrives", async () => {
      arrived.length = 0; // the other checks send requests too, in any order
      expect(await run("post")).toMatchObject({
        status: 200,
        encrypted: true,
        type: expect.stringContaining("application/json") as string,
        text: '{"body":{"card":"marker-4242"},"q":"1"}',
      });
      expect(await run("get")).toMatchObject({ encrypted: true, text: "you" });
      expect(await run("upload")).toMatchObject({
        encrypted: true,
        text: '[{"title":"marker-title"},150000]',
      });
      expect(arrived).toHaveLength(3);
      expect(arrived.join("\n")).not.toContain("marker");
      expect(arrived[0]).toStartWith(" BX"); // control: the bodies were seen
      expect(arrived[1].length).toBeGreaterThan(100);
    }, 30_000);

    it("does the same through @bunnery/client, a retry included", async () => {
      arrived.length = 0;
      expect(await run("client")).toEqual([
        4,
        [{ body: { card: "marker-4242" }, q: "1" }, true],
        ["you", true],
        [[{ title: "marker-title" }, 150_000], true],
      ]);
      expect(arrived).toHaveLength(3);
      expect(arrived.join("\n")).not.toContain("marker");
      expect(arrived[0]).toStartWith(" BX"); // control: the bodies were seen
    }, 30_000);

    it("reads a reply as it is written", async () => {
      expect(await run("stream")).toEqual(["1\n", "2\n"]);
    }, 30_000);

    it("reads an error encrypted, and refuses a plain reply", async () => {
      expect(await run("failed")).toMatchObject({
        status: 500,
        encrypted: true,
      });
      expect(await run("plain")).toBe("PlaintextReplyError");
    }, 30_000);

    it("checks a reply without a body, from this origin and from another", async () => {
      const real = [
        [204, true, true],
        [204, true, true],
        [200, true, true],
      ];
      expect(await run("bodiless", "")).toEqual(real);
      expect(await run("bodiless", origin)).toEqual(real);
      const refused = Array.from({ length: 3 }, () => "PlaintextReplyError");
      expect(await run("bodiless", origin, `${origin}/forged`)).toEqual(
        refused,
      );
    }, 30_000);

    it("seals the query as it arrives, however it is written", async () => {
      // The last one is a fragment alone, which Bun 1.4.2's own fetch() sends.
      expect(await run("queries", [...QUERIES, "#part?a=1"])).toEqual([]);
      // Control: the check compares.
      expect(await run("queries", ["?a=1", "/none"])).toHaveLength(3);
    }, 30_000);

    it("sends the referrer the page asked for, and no other", async () => {
      const { href } = new URL(await view!.evaluate<string>("location.href"));
      expect(await run("referer", {})).toBe(href);
      expect(
        await run("referer", { referrerPolicy: "no-referrer" }),
      ).toBeNull();
      expect(await run("referer", { referrer: "" })).toBeNull();
      expect(await run("referer", { referrer: "/elsewhere" })).toBe(
        new URL("/elsewhere", href).href,
      );
    }, 30_000);

    it("keeps every field of a Request, and refuses integrity", async () => {
      const differ = (await run("fields")) as Record<string, boolean[]>;
      const same = [true, true, true, true];
      expect(Object.keys(differ).length).toBeGreaterThan(12);
      for (const [name, values] of Object.entries(differ)) {
        expect([name, values]).toEqual([
          name,
          name === "aborted" ? [true] : same,
        ]);
      }
      expect(await run("integrity")).toBe(
        "encryptedFetch() cannot check integrity: the reply arrives encrypted",
      );
    }, 30_000);

    it("stops when the request is aborted", async () => {
      expect(await run("aborted")).toBe("AbortError");
    }, 30_000);
  },
);
