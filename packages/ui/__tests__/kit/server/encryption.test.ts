/**
 * The served `encryption` option of every served UI (jobs, security, the
 * docs viewer and the sign-in pages): checked by
 * the kit's `resolveEncryption()` with `@bunnery/encryption`'s own reader,
 * carried to the page in its config, and read there by
 * `servedEncryptor()`, which loads `@bunnery/encryption` only at the first
 * request and encrypts through the `fetch` it is given. Unset, the config
 * says `null` and the page sends plain requests. The page's in-memory build
 * leaves a lazily imported peer that is not installed out of the bundle
 * (`missingPeers`), so a page builds without it. Nothing is sent until the
 * encryptor's chunk has loaded: a failed load fails the request, never
 * sends it plain. The docs viewer sends a thunk's document, from its own
 * route, plain, and everything else encrypted. The Chrome checks are in
 * `../e2e/encryptedMount.e2e.test.ts` and `../e2e/encryptedServed.e2e.test.ts`.
 */
import { ConfigError as CommonConfigError } from "@bunnery/common";
import { ConfigError as JobsConfigError } from "@bunnery/jobs";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ServedChunk } from "../../../app/kit/servedEncryptor";
import { isServedEncryptionOrNull } from "../../../app/kit/servedEncryption";
import { servedEncryptor, servedFetch } from "../../../app/kit/servedEncryptor";
import { createDocsClient } from "../../../app/docs/api/client";
import { docsServedFetch } from "../../../app/docs/servedFetch";
import { authUiConfigOf } from "../../../lib/auth/authUi";
import {
  buildAssets,
  LAZY_PAGE_PEERS,
  missingPeers,
  PACKAGE_DIR,
} from "../../../lib/kit/assets";
import { loadEncryption, resolveEncryption } from "../../../lib/kit/served";
import { fixtureSecurityUi } from "../../security/server/helpers";
import { fixtureUi } from "../../jobs/server/helpers";
import { fixtureDocsUi } from "../../docs/server/helpers";
import { fixtureAuthUi } from "../../auth/server/helpers";

const { publicKey, privateKey } = generateEncryptionKeys();

/** `fail` building a plain `Error`. */
const fail = (message: string) => new Error(message);

/** The media type of an encrypted body. */
const MEDIA_TYPE = "application/vnd.bunnery.encrypted";

describe("resolveEncryption", () => {
  it("is null when unset, and the key as given, frozen", () => {
    expect(resolveEncryption(undefined, fail)).toBeNull();
    const resolved = resolveEncryption({ publicKeys: publicKey }, fail);
    expect(resolved).toEqual({ publicKeys: publicKey });
    expect(Object.isFrozen(resolved)).toBe(true);
  });

  it("refuses anything but { publicKeys: <text> }", () => {
    for (const bad of [
      null,
      "bxp1.x",
      [publicKey],
      {},
      { publicKeys: " " },
      { publicKeys: [publicKey] },
    ]) {
      expect(
        () => resolveEncryption(bad as never, fail),
        JSON.stringify(bad),
      ).toThrow(
        'encryption must be { publicKeys: "bxp1.…" }, the public key of the decryptor the API opens requests with',
      );
    }
  });

  it("reads the key at start-up, with @bunnery/encryption's own reader", () => {
    expect(() => resolveEncryption({ publicKeys: "bxp1.nope" }, fail)).toThrow(
      /^encryption\.publicKeys: /,
    );
  });

  it("carries an audience, checked by @bunnery/encryption's own rule", () => {
    expect(
      resolveEncryption(
        { publicKeys: publicKey, audience: "acme-admin" },
        fail,
      ),
    ).toEqual({ publicKeys: publicKey, audience: "acme-admin" });
    for (const bad of ["", 3, "x".repeat(257)]) {
      expect(
        () =>
          resolveEncryption(
            { publicKeys: publicKey, audience: bad as never },
            fail,
          ),
        JSON.stringify(bad),
      ).toThrow(
        "encryption.audience must be a string of 1 to 256 characters, the same on both sides",
      );
    }
  });

  it("refuses to start without @bunnery/encryption installed", () => {
    expect(() =>
      resolveEncryption({ publicKeys: publicKey }, fail, () => undefined),
    ).toThrow(
      "encryption needs @bunnery/encryption installed: the page encrypts with its createEncryptor()",
    );
    // Here it is installed: the default loader finds it.
    expect(typeof loadEncryption()?.createEncryptor).toBe("function");
  });
});

describe("the UIs' encryption option", () => {
  const UIS = [
    ["jobsUi()", (options: object) => fixtureUi(options), JobsConfigError],
    [
      "securityUi()",
      (options: object) => fixtureSecurityUi(options),
      CommonConfigError,
    ],
  ] as const;
  for (const [name, make, ConfigError] of UIS) {
    it(`${name}: in the page's config, null when unset, and a bad one is its ConfigError`, () => {
      const config = (ui: { config: object }) =>
        (ui.config as { encryption?: unknown }).encryption;
      expect(config(make({}))).toBeNull();
      expect(config(make({ encryption: { publicKeys: publicKey } }))).toEqual({
        publicKeys: publicKey,
      });
      expect(() => make({ encryption: { publicKeys: "bxp1.nope" } })).toThrow(
        ConfigError,
      );
      expect(() => make({ encryption: publicKey })).toThrow(ConfigError);
    });
  }

  it("authUi(): in the pages' config, null when unset, and a bad one is its ConfigError", async () => {
    const config = async (options: object) =>
      (
        (await authUiConfigOf(fixtureAuthUi(options))) as {
          encryption?: unknown;
        }
      ).encryption;
    expect(await config({})).toBeNull();
    expect(
      await config({ encryption: { publicKeys: publicKey, audience: "acme" } }),
    ).toEqual({ publicKeys: publicKey, audience: "acme" });
    expect(() =>
      fixtureAuthUi({ encryption: { publicKeys: "bxp1.nope" } }),
    ).toThrow(CommonConfigError);
    expect(() => fixtureAuthUi({ encryption: publicKey as never })).toThrow(
      /^authUi\(\): encryption must be/,
    );
  });

  it("docsUi(): in the viewer's config, null when unset, and a bad one is its ConfigError", () => {
    const config = (options: object) =>
      (fixtureDocsUi(options).config as { encryption?: unknown }).encryption;
    expect(config({})).toBeNull();
    expect(config({ encryption: { publicKeys: publicKey } })).toEqual({
      publicKeys: publicKey,
    });
    expect(() =>
      fixtureDocsUi({ encryption: { publicKeys: "bxp1.nope" } }),
    ).toThrow(CommonConfigError);
  });
});

describe("the served page fails closed", () => {
  /** A `fetch` that records what it is given (a path is read on `http://x.test`). */
  const recorder = () => {
    const sent: {
      url: string;
      type: string | null;
      sealedHeader: boolean;
      body: string;
    }[] = [];
    const fetch = async (input: string, init: RequestInit) => {
      const request = new Request(new URL(input, "http://x.test").href, init);
      sent.push({
        url: request.url,
        type: request.headers.get("content-type"),
        sealedHeader: request.headers.has("x-bunnery-encryption"),
        body: request.method === "GET" ? "" : await request.text(),
      });
      return new Response("no", { status: 415 });
    };
    return { sent, fetch };
  };
  const real = () => import("../../../app/kit/servedSend");

  it("sends nothing while the encryptor's chunk cannot load, and tries again at the next request", async () => {
    const { sent, fetch } = recorder();
    let fail = true;
    const load = (): Promise<ServedChunk> =>
      fail ? Promise.reject(new Error("chunk failed")) : real();
    const encryptor = servedEncryptor({ publicKeys: publicKey }, load)!;
    const send = servedFetch(encryptor, fetch, load);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "payroll-marker" }),
    };
    await expect(send("http://api.test/sign-in", init)).rejects.toThrow(
      "chunk failed",
    );
    expect(sent).toEqual([]);
    fail = false;
    await send("http://api.test/sign-in", init);
    expect(sent).toHaveLength(1);
    expect(sent[0].type).toBe(MEDIA_TYPE);
    expect(sent[0].body).not.toContain("payroll-marker");
  });

  it("negative control: the same request through a plain fetch carries the marker", async () => {
    const { sent, fetch } = recorder();
    await fetch("http://api.test/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "payroll-marker" }),
    });
    expect(sent[0].body).toContain("payroll-marker");
  });

  it("the docs viewer: a thunk's document from its own route plain, a URL document and a marked operation's try-it encrypted", async () => {
    const { sent, fetch } = recorder();
    const encryption = { publicKeys: publicKey };
    const thunked = docsServedFetch(
      { basePath: "/docs", documentUrl: "/docs/document.json", encryption },
      fetch,
      real,
    )!;
    await thunked("/docs/document.json", { method: "GET" });
    await thunked(
      "http://x.test/api/queues",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "payroll-marker" }),
      },
      { encrypted: true },
    );
    // Only the exact route is the viewer's own: anything else is encrypted.
    await thunked("http://x.test/docs/document.json", { method: "GET" });
    const fromUrl = docsServedFetch(
      {
        basePath: "/docs",
        documentUrl: "http://x.test/api/openapi.json",
        encryption,
      },
      fetch,
      real,
    )!;
    await fromUrl("http://x.test/api/openapi.json", { method: "GET" });
    expect(
      sent.map((request) => [
        new URL(request.url).pathname,
        request.type === MEDIA_TYPE || request.sealedHeader,
      ]),
    ).toEqual([
      ["/docs/document.json", false],
      ["/api/queues", true],
      ["/docs/document.json", true],
      ["/api/openapi.json", true],
    ]);
    expect(sent[1].body).not.toContain("payroll-marker");
    // Without `encryption`: the plain fetch as given.
    expect(
      docsServedFetch(
        {
          basePath: "/docs",
          documentUrl: "/api/openapi.json",
          encryption: null,
        },
        fetch,
      ),
    ).toBe(fetch);
  });

  it("the docs viewer: an unmarked operation's try-it goes plain, a marked one encrypted", async () => {
    const { sent, fetch } = recorder();
    const viewer = docsServedFetch(
      {
        basePath: "/docs",
        documentUrl: "http://x.test/api/openapi.json",
        encryption: { publicKeys: publicKey },
      },
      fetch,
      real,
    )!;
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "payroll-marker" }),
    };
    await viewer("http://x.test/api/plain", init, { encrypted: false });
    await viewer("http://x.test/api/sealed", init, { encrypted: true });
    expect(
      sent.map((request) => [
        new URL(request.url).pathname,
        request.type === MEDIA_TYPE || request.sealedHeader,
      ]),
    ).toEqual([
      ["/api/plain", false],
      ["/api/sealed", true],
    ]);
    expect(sent[0].body).toContain("payroll-marker");
    expect(sent[1].body).not.toContain("payroll-marker");
  });

  it("the docs client tells its fetch whether a try-it operation is marked; its other requests say nothing", async () => {
    const calls: unknown[] = [];
    const client = createDocsClient({
      base: "http://x.test/api",
      csrfHeader: null,
      fetch: (_input, _init, call) => {
        calls.push(call);
        return Promise.resolve(Response.json([]));
      },
    });
    await client.requestRaw("GET", "/plain", { encrypted: false });
    await client.requestRaw("GET", "/sealed", { encrypted: true });
    await client.request("GET", "/openapi.json");
    expect(calls).toEqual([
      { encrypted: false },
      { encrypted: true },
      undefined,
    ]);
  });

  it("negative control: with the mark ignored, the unmarked try-it is encrypted too", async () => {
    const { sent, fetch } = recorder();
    const viewer = docsServedFetch(
      {
        basePath: "/docs",
        documentUrl: "http://x.test/api/openapi.json",
        encryption: { publicKeys: publicKey },
      },
      fetch,
      real,
    )!;
    // A client that drops what the document says about the operation.
    await viewer("http://x.test/api/plain", { method: "GET" });
    expect(sent).toHaveLength(1);
    expect(sent[0].sealedHeader || sent[0].type === MEDIA_TYPE).toBe(true);
  });
});

describe("servedEncryptor", () => {
  it("is none for a plain page, or a config from before the option", () => {
    expect(servedEncryptor(undefined)).toBeUndefined();
    expect(servedEncryptor(null)).toBeUndefined();
  });

  it("loads @bunnery/encryption at the first request, and encrypts through the fetch it is given", async () => {
    const encryptor = servedEncryptor({ publicKeys: publicKey })!;
    expect(typeof encryptor["~channel"]).toBe("function");
    const sent: { type: string | null; body: string }[] = [];
    const send = await encryptor["~fetch"]({
      fetch: async (request) => {
        sent.push({
          type: request.headers.get("content-type"),
          body: await request.text(),
        });
        return new Response("no", { status: 415 });
      },
    });
    await send("http://api.test/queues", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "payroll-marker" }),
    }).catch(() => undefined);
    expect(sent).toHaveLength(1);
    expect(sent[0].type).toBe(MEDIA_TYPE);
    expect(sent[0].body).not.toContain("payroll-marker");
  });

  it("names its audience on every request: a decryptor checking it opens them, one checking another refuses", async () => {
    const { BunRouter } = await import("@bunnery/common");
    const { createDecryptor } = await import("@bunnery/encryption/server");
    const { encryptedRoute } = await import("@bunnery/encryption/http");
    const server = (audience: string) => {
      const router = new BunRouter();
      router.use(
        encryptedRoute(createDecryptor({ keys: privateKey, audience })),
      );
      router.post("/queues", (_req, res) => {
        res.json({ ok: true });
      });
      return router;
    };
    const status = async (audience: string) => {
      const router = server(audience);
      const send = await servedEncryptor({
        publicKeys: publicKey,
        audience: "acme-admin",
      })!["~fetch"]({ fetch: (request) => router.fetch(request) });
      const response = await send("http://localhost/queues", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "payroll-marker" }),
      });
      return response.status;
    };
    expect(await status("acme-admin")).toBe(200);
    expect(await status("someone-else")).toBe(400);
  });

  it("reads a config's encryption: null or { publicKeys, audience? } with text", () => {
    expect(isServedEncryptionOrNull(null)).toBe(true);
    expect(isServedEncryptionOrNull({ publicKeys: publicKey })).toBe(true);
    expect(
      isServedEncryptionOrNull({ publicKeys: publicKey, audience: "acme" }),
    ).toBe(true);
    expect(
      isServedEncryptionOrNull({ publicKeys: publicKey, audience: "" }),
    ).toBe(false);
    for (const bad of [
      undefined,
      "x",
      [],
      {},
      { publicKeys: "" },
      { publicKeys: 1 },
    ])
      expect(isServedEncryptionOrNull(bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("a page's lazily imported peers", () => {
  const dir = mkdtempSync(
    join(PACKAGE_DIR, "__tests__", "kit", "server", ".lazy-peer-"),
  );
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const MISSING = "@bunnery/not-installed-peer";
  const entry = join(dir, "entry.ts");
  writeFileSync(
    entry,
    `export const load = () => import(${JSON.stringify(MISSING)});\n(globalThis as { load?: unknown }).load = load;\n`,
  );

  it("lists those that are not installed", () => {
    expect(LAZY_PAGE_PEERS).toContain("@bunnery/encryption");
    expect(missingPeers()).toEqual([]);
    expect(missingPeers(["@bunnery/encryption", MISSING])).toEqual([MISSING]);
  });

  it("builds a page that imports a missing one lazily, leaving the import as written", async () => {
    const assets = await buildAssets({
      entry,
      external: [MISSING],
      sourcemap: "none",
    });
    const text = new TextDecoder().decode(
      assets.files.get(assets.entry.js)!.body,
    );
    expect(text).toContain(MISSING);
  });

  it("negative control: without it left out, the build fails on the missing one", async () => {
    await expect(
      buildAssets({ entry, external: [], sourcemap: "none" }),
    ).rejects.toThrow(MISSING);
  });
});
