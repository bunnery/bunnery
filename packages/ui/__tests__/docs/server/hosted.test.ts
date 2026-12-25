/**
 * `lib/hosted.ts`: the one module a host router (@bunnery/common's `"self-hosted"`
 * docs viewer) imports for the bundle and the shell.
 */
import { describe, expect, it } from "bun:test";
import { createTestLogger } from "@bunnery/common";
import {
  ASSET_CACHE_CONTROL,
  createNonce,
  createShellRenderer,
  cspHeader,
  DEFAULT_DIST_DIR,
  DEFAULT_ENTRY,
  hostedLanguage,
  resolveHostedAssets,
  resolveAssetSource,
} from "../../../lib/docs/hosted";

describe("lib/hosted", () => {
  it("re-exports the bundle and shell machinery", () => {
    expect(typeof resolveAssetSource).toBe("function");
    expect(typeof createShellRenderer).toBe("function");
    expect(typeof cspHeader).toBe("function");
    expect(typeof createNonce).toBe("function");
    expect(DEFAULT_DIST_DIR).toContain("dist");
    expect(DEFAULT_ENTRY).toContain("main.tsx");
    expect(ASSET_CACHE_CONTROL).toBe("public, max-age=31536000, immutable");
  });

  it("hostedLanguage checks the language options with the docs viewer's keys, and answers per request", () => {
    const fail = (message: string) => new Error(message);
    const language = hostedLanguage(
      {
        locales: ["en", "fr"],
        messages: { fr: { "docs.viewer.loading": "Chargement" } },
      },
      fail,
    );
    expect(language.negotiates).toBe(true);
    const asking = (value: string) =>
      ({
        get: (name: string) =>
          name.toLowerCase() === "accept-language" ? value : null,
      }) as never;
    expect(language.localeOf(asking("fr-CA, en;q=0.5"))).toBe("fr");
    expect(language.localeOf(asking("de"))).toBe("en");
    const config = language.configFor("fr", "/docs/asyncapi");
    expect(config.locale).toBe("fr");
    expect(config.messagesPath).toBe("/docs/asyncapi/i18n");
    // A fixed language does not negotiate.
    expect(hostedLanguage({ locale: "fr" }, fail).negotiates).toBe(false);
    // Control: a key the viewer does not have is refused, naming it.
    expect(() =>
      hostedLanguage({ messages: { fr: { "docs.viewer.nope": "Non" } } }, fail),
    ).toThrow("docs.viewer.nope");
  });

  it("resolves the viewer's bundle (dist when present, else an in-memory build)", async () => {
    const { logger } = createTestLogger();
    const assets = await resolveHostedAssets(logger)();
    expect(assets.entry.js).toMatch(/^main-[\w-]+\.js$/);
    expect(assets.files.get(assets.entry.js)?.integrity).toMatch(/^sha384-/);
  }, 60_000);
});
