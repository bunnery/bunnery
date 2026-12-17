/**
 * In a real browser: the main entry, bundled, encrypts in headless Chrome
 * (its own WebCrypto, not Bun's) and Bun decrypts what it posts. Chrome also
 * reports whether the error it gives on a page without WebCrypto is ours.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH` overrides the
 * search).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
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

/** What the page does: encrypts text and 200 KB of bytes, and gives both back. */
const PAGE = `
import { createEncryptor, EncryptionUnsupportedError } from "./lib/index.ts";
window.run = async (publicKeys) => {
  const encryptor = createEncryptor({ publicKeys });
  const bytes = new Uint8Array(200_000).map((_, i) => i % 251);
  return JSON.stringify({
    secure: isSecureContext,
    mlKem: "encapsulateBits" in crypto.subtle,
    text: await encryptor.encrypt("naïve ✓", { purpose: "text" }),
    bytes: await encryptor.encrypt(bytes, { purpose: "bytes" }),
  });
};
window.classic = async (publicKeys) => {
  Object.defineProperty(crypto.subtle, "encapsulateBits", { value: undefined, configurable: true });
  try {
    return await createEncryptor({ publicKeys }).encrypt("x", { purpose: "text" });
  } finally {
    delete crypto.subtle.encapsulateBits;
  }
};
window.fail = async (publicKeys) => {
  Object.defineProperty(crypto, "subtle", { value: undefined, configurable: true });
  try {
    await createEncryptor({ publicKeys }).encrypt("x", { purpose: "x" });
    return "encrypted";
  } catch (error) {
    return error instanceof EncryptionUnsupportedError ? error.reason : String(error);
  } finally {
    delete crypto.subtle;
  }
};
document.title = "ready";
`;

describe.skipIf(chromePath === undefined)(
  `encrypting in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    const keys = pair();
    let server: Bun.Server<undefined> | undefined;
    let view: Bun.WebView | undefined;
    let profile: string | undefined;

    beforeAll(async () => {
      const entry = join(import.meta.dir, "..", "chrome-page.ts");
      const built = await Bun.build({
        entrypoints: [entry],
        files: { [entry]: PAGE },
        target: "browser",
        minify: true,
      });
      const script = await built.outputs[0].text();
      server = Bun.serve({
        port: 0,
        fetch: (request) =>
          new URL(request.url).pathname === "/page.js"
            ? new Response(script, {
                headers: { "content-type": "text/javascript" },
              })
            : new Response(
                '<!doctype html><title>loading</title><script type="module" src="/page.js"></script>',
                { headers: { "content-type": "text/html" } },
              ),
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
      await view.navigate(`http://localhost:${server.port}/`);
      const deadline = Date.now() + 20_000;
      while ((await view.evaluate("document.title")) !== "ready") {
        if (Date.now() > deadline) throw new Error("the page never loaded");
        await Bun.sleep(25);
      }
    }, 60_000);

    // Closing Chrome can outlast bun:test's 5 s default on a loaded machine.
    afterAll(async () => {
      view?.close();
      await server?.stop(true);
      if (profile !== undefined)
        rmSync(profile, { recursive: true, force: true });
    }, 30_000);

    it("Bun decrypts what Chrome encrypted", async () => {
      const decryptor = createDecryptor({ keys: keys.privateKey });
      const sent = JSON.parse(
        await view!.evaluate<string>(
          `window.run(${JSON.stringify(keys.publicKey)})`,
        ),
      ) as { secure: boolean; mlKem: boolean; text: string; bytes: string };
      expect(sent.secure).toBe(true);
      expect(await decryptor.decrypt(sent.text, { purpose: "text" })).toBe(
        "naïve ✓",
      );
      // Chrome 155 and later protect it against a quantum computer too.
      expect(decryptor.stats()[0].postQuantum).toBe(sent.mlKem ? 1 : 0);
      const bytes = (await decryptor.decrypt(sent.bytes, {
        purpose: "bytes",
      })) as Uint8Array;
      expect(Bun.hash(bytes)).toBe(
        Bun.hash(new Uint8Array(200_000).map((_, i) => i % 251)),
      );
    }, 30_000);

    it("Bun decrypts what a browser without ML-KEM encrypted", async () => {
      const decryptor = createDecryptor({ keys: keys.privateKey });
      const message = await view!.evaluate<string>(
        `window.classic(${JSON.stringify(keys.publicKey)})`,
      );
      expect(await decryptor.decrypt(message, { purpose: "text" })).toBe("x");
      expect(decryptor.stats()[0]).toMatchObject({ opened: 1, postQuantum: 0 });
    }, 30_000);

    it("a page without WebCrypto gets an error that says so", async () => {
      expect(
        await view!.evaluate<string>(
          `window.fail(${JSON.stringify(keys.publicKey)})`,
        ),
      ).toBe("insecure-context");
    }, 30_000);
  },
);
