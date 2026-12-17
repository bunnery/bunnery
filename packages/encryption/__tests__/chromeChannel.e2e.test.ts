/**
 * An encrypted channel in a real browser: headless Chrome opens it with the
 * real client, over its own WebCrypto and `WebSocket`, through the proxy that
 * records what is on the wire.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH` overrides the
 * search).
 */
import type { RouterMiddlewareHandler } from "@bunnery/common";
import type { Served } from "./channelHelpers";
import { Buffer } from "node:buffer";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { keys, proxyTo, secret, serve } from "./channelHelpers";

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
const page = (publicKey: string, path: string): string => `
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { createEncryptor } from "./lib/index.ts";
let encryptor = createEncryptor({ publicKeys: ${JSON.stringify(publicKey)} });
let room;
const news = [];
const waitFor = async (check) => {
  for (let i = 0; i < 400; i++) { if (check()) return; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error("waited too long");
};
window.open_ = async (port) => {
  news.length = 0;
  room?.close();
  room = channel(createClient({ baseUrl: "http://localhost:" + port }),
    { path: ${JSON.stringify(path)}, encrypted: true, replies: { say: "said" } },
    { params: { room: "café" }, encryptor, reconnect: { initialMs: 20, maxMs: 50 } });
  room.on("news", ({ text }) => news.push(text));
  return (await room.request("say", { text: "marker é" })).text;
};
window.classic = async (port) => {
  // As in a browser without ML-KEM.
  SubtleCrypto.prototype.encapsulateBits = undefined;
  return window.open_(port);
};
window.many = async () => {
  for (let i = 0; i < 200; i++) room.send("tell", { text: "marker " + i });
  await waitFor(() => news.length >= 200);
  return news.every((text, i) => text === "heard marker " + i);
};
window.join_ = async () => {
  const before = news.length;
  room.send("join", { topic: "all" });
  await waitFor(() => news.length > before);
  return news.at(-1);
};
window.last = async (count) => { await waitFor(() => news.at(-1) === count); return true; };
window.again = async () => (await room.request("say", { text: "marker" }, { retry: true })).text;
window.large = async () => (await room.request("say", { text: "x".repeat(900000) })).text.length;
window.refused = async () => {
  try { channel(createClient({ baseUrl: location.origin }), { path: "/rooms/:room", encrypted: true }, { params: { room: "a" } }); return "opened"; }
  catch (error) { return error.message; }
};
document.title = "ready";
`;

describe.skipIf(chromePath === undefined)(
  `an encrypted channel in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let served: Served;
    let proxy: ReturnType<typeof proxyTo>;
    let view: Bun.WebView | undefined;
    let profile: string | undefined;

    beforeAll(async () => {
      served = await serve(secret, {
        websocket: { maxPayloadLength: 2 ** 22 },
      });
      proxy = proxyTo(served.port);
      const entry = join(import.meta.dir, "..", "chrome-channel-page.ts");
      const built = await Bun.build({
        entrypoints: [entry],
        files: { [entry]: page(keys.publicKey, secret.meta.path) },
        target: "browser",
        minify: true,
      });
      const script = await built.outputs[0].text();
      served.adapter.get("/page.js", (_req, res) => {
        res.type("text/javascript").send(script);
      });
      served.adapter.get("/", (_req, res) => {
        res
          .type("html")
          .send(
            '<!doctype html><title>loading</title><script type="module" src="/page.js"></script>',
          );
      });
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
      await view.navigate(`http://localhost:${served.port}/`);
      const deadline = Date.now() + 20_000;
      while ((await view.evaluate("document.title")) !== "ready") {
        if (Date.now() > deadline) throw new Error("the page never loaded");
        await Bun.sleep(25);
      }
    }, 60_000);

    // Closing Chrome can outlast bun:test's 5 s default on a loaded machine.
    afterAll(async () => {
      view?.close();
      proxy.stop();
      await served.stop();
      if (profile !== undefined)
        rmSync(profile, { recursive: true, force: true });
    }, 30_000);

    /** What one of the page's functions answers. */
    const run = async (name: string, ...given: unknown[]): Promise<unknown> =>
      JSON.parse(
        await view!.evaluate<string>(
          `window.${name}(...${JSON.stringify(given)}).then(JSON.stringify, (error) => JSON.stringify(String(error)))`,
        ),
      ) as unknown;

    /** Everything that was on the wire, as text that keeps every ASCII run. */
    const onTheWire = (): string =>
      proxy.wire
        .map(({ data }) =>
          typeof data === "string"
            ? data
            : Buffer.from(data).toString("latin1"),
        )
        .join("\n");

    // One after another: each check goes on with the connection of the last.
    it("works, with either suite, and nothing readable is on the wire", async () => {
      for (const [name, suite] of [
        ["open_", 2],
        ["classic", 1],
      ] as const) {
        proxy.wire.length = 0;
        expect(await run(name, proxy.port)).toBe("MARKER É");
        expect((proxy.wire[0].data as Uint8Array)[3]).toBe(suite);
        expect(await run("many")).toBe(true);
        expect(await run("large")).toBe(900_000);
        expect(await run("join_")).toBe("joined all");
        expect(await served.publish("all", "marker news")).toBeGreaterThan(0);
        expect(await run("last", "marker news")).toBe(true);
        expect(proxy.wire.length).toBeGreaterThan(400);
        expect(proxy.wire.every(({ data }) => typeof data !== "string")).toBe(
          true,
        );
        expect(onTheWire().toLowerCase()).not.toContain("marker");
        // Control: what was sent was seen, in full.
        expect(onTheWire().length).toBeGreaterThan(1_800_000);

        // A changed frame ends the connection, and the next one works.
        const { connections } = proxy;
        proxy.change = ({ to, data }) => {
          if (to !== "client") return [data];
          proxy.change = ({ data: later }) => [later];
          const bytes = new Uint8Array(data as Uint8Array);
          bytes[3] ^= 1;
          return [bytes];
        };
        expect(await run("again")).toBe("MARKER");
        expect(proxy.connections).toBe(connections + 1);
        expect(proxy.closes.at(-1)).toEqual({
          by: "client",
          code: 4700,
          reason: "ENCRYPTION_FAILED",
        });
      }
    }, 60_000);

    it("is not opened without an encryptor", async () => {
      expect(await run("refused")).toContain("needs the encryptor option");
    }, 30_000);

    // The last one: it leaves the page. The check is the README's.
    it("can be kept from the pages of another site, which nothing else stops", async () => {
      const pages = [`http://localhost:${served.port}`];
      const ownPages: RouterMiddlewareHandler = (req, res, next) => {
        const origin = req.get("origin");
        if (origin === null || pages.includes(origin)) next();
        else res.status(403).send("Not from this site");
      };
      const handler = { message() {} };
      served.adapter.ws("/checked", ownPages, handler);
      served.adapter.ws("/open", handler);
      const connect = (path: string) =>
        view!.evaluate<string>(`new Promise((resolve) => {
          const socket = new WebSocket("ws://localhost:${served.port}${path}");
          socket.onopen = () => { socket.close(); resolve("opened"); };
          socket.onerror = () => resolve("refused");
        })`);
      expect(await connect("/checked")).toBe("opened");
      // The same page, from another address.
      await view!.navigate(`http://127.0.0.1:${served.port}/`);
      expect(await connect("/checked")).toBe("refused");
      expect(await connect("/open")).toBe("opened"); // control
      // What is no browser sends no Origin.
      const plain = new WebSocket(`ws://localhost:${served.port}/checked`);
      await new Promise((resolve, reject) => {
        plain.onopen = resolve;
        plain.onerror = reject;
      });
      plain.close();
    }, 30_000);
  },
);
