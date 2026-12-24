/**
 * A served page's language: `Accept-Language` negotiated among the offered
 * languages (with `Vary`), the page's config carrying the host's messages
 * for that language's chain, the preload of its built-in chunk with its
 * integrity, the `<basePath>/i18n/<locale>.json` route with a strong ETag,
 * and the build's `locales` map in the manifest, checked when a `dist/` is
 * loaded. Through `router.fetch()`, no socket.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildAssets,
  loadDistAssets,
  writeAssets,
} from "../../../lib/kit/assets";
import { fixtureSecurityUi } from "../../security/server/helpers";

const LOCALES_ENTRY = join(
  import.meta.dir,
  "fixtures",
  "locales-app",
  "entry.ts",
);

/** The security UI over the two-language fixture page. */
function fixture(options: Parameters<typeof fixtureSecurityUi>[0] = {}) {
  return fixtureSecurityUi(options, { entry: LOCALES_ENTRY });
}

/** The shell's HTML and config for `headers`. */
async function shell(
  ui: ReturnType<typeof fixture>,
  headers: Record<string, string> = {},
) {
  const response = await ui.router.fetch("/", { headers });
  const html = await response.text();
  const json =
    /<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(
      html,
    )![1]!;
  const config = JSON.parse(json) as {
    i18n: { locale: string; dir: string; messages: Record<string, unknown> };
  };
  return { response, html, config };
}

const FRENCH = { "kit.locale.label": "Langue" };
const ARABIC = { "kit.locale.label": "اللغة" };

describe("a served page's language", () => {
  it("answers in Accept-Language's choice among the offered, with Vary", async () => {
    const ui = fixture({ messages: { fr: FRENCH, ar: ARABIC } });
    const { response, html, config } = await shell(ui, {
      "accept-language": "fr-CH, fr;q=0.9, en;q=0.8",
    });
    expect(response.headers.get("vary")).toBe("Accept-Language");
    expect(html).toContain('<html lang="fr" dir="ltr">');
    expect(config.i18n.locale).toBe("fr");
    expect(config.i18n.messages).toEqual({ fr: FRENCH });

    const arabic = await shell(ui, { "accept-language": "ar" });
    expect(arabic.html).toContain('<html lang="ar" dir="rtl">');
    expect(arabic.config.i18n.messages).toEqual({ ar: ARABIC });
  });

  it("falls back to the start for a header that names nothing offered, or none", async () => {
    const ui = fixture({ messages: { fr: FRENCH } });
    const cases: Record<string, string>[] = [
      { "accept-language": "de, *;q=0.5" },
      {},
    ];
    for (const headers of cases) {
      const { html, config } = await shell(ui, headers);
      expect(html).toContain('<html lang="en" dir="ltr">');
      expect(config.i18n.locale).toBe("en");
    }
  });

  it("does not negotiate a fixed locale, nor send Vary", async () => {
    const ui = fixture({ locale: "fr", messages: { fr: FRENCH } });
    const { response, html } = await shell(ui, { "accept-language": "en" });
    expect(response.headers.get("vary")).toBeNull();
    expect(html).toContain('<html lang="fr" dir="ltr">');
  });

  it("preloads the language's built-in chunk with its integrity, and no other", async () => {
    const ui = fixture({ locales: ["en", "fr", "pt-BR"] });
    const french = await shell(ui, { "accept-language": "fr" });
    const preloads = [
      ...french.html.matchAll(/<link rel="modulepreload"[^>]*>/g),
    ].map(([tag]) => tag);
    expect(preloads).toHaveLength(1);
    expect(preloads[0]).toMatch(
      /href="\/security\/assets\/locale\.fr-[a-z0-9]+\.js" integrity="sha384-[^"]+" nonce="/,
    );
    const href = /href="([^"]+)"/.exec(preloads[0]!)![1]!;
    const chunk = await ui.router.fetch(href.slice("/security".length));
    expect(chunk.status).toBe(200);
    expect(await chunk.text()).toContain("fixture-french-marker");

    const english = await shell(ui, { "accept-language": "en" });
    expect(english.html).not.toContain("modulepreload");
  });

  it("serves the host's messages of each offered language with a strong ETag", async () => {
    const ui = fixture({
      locales: ["en", "fr", "pt-BR"],
      messages: { fr: FRENCH },
    });
    const response = await ui.router.fetch("/i18n/fr.json");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
    const etag = response.headers.get("etag")!;
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    expect(await response.json()).toEqual(FRENCH);

    const again = await ui.router.fetch("/i18n/fr.json", {
      headers: { "if-none-match": etag },
    });
    expect(again.status).toBe(304);

    // A built-in language the host gave nothing for: an empty object.
    const portuguese = await ui.router.fetch("/i18n/pt-BR.json");
    expect(await portuguese.json()).toEqual({});
  });

  it("answers 404 for a language not offered, or a name that is not one", async () => {
    const ui = fixture({ messages: { fr: FRENCH } });
    for (const path of ["/i18n/de.json", "/i18n/fr.txt", "/i18n/x", "/i18n"]) {
      expect((await ui.router.fetch(path)).status, path).toBe(404);
    }
  });

  it("points the page at its messages route", async () => {
    const ui = fixture({ messages: { fr: FRENCH } });
    expect(ui.config.i18n!.messagesPath).toBe("/security/i18n");
  });
});

describe("the build's languages", () => {
  const dir = mkdtempSync(join(tmpdir(), "bun-ui-locales-"));
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("are named in the manifest and checked when the dist is loaded", async () => {
    const assets = await buildAssets({
      entry: LOCALES_ENTRY,
      sourcemap: "none",
    });
    expect(Object.keys(assets.locales ?? {}).toSorted()).toEqual([
      "fr",
      "pt-BR",
    ]);
    const manifest = await writeAssets(assets, dir);
    expect(manifest.locales!.fr).toMatch(/^locale\.fr-[a-z0-9]+\.js$/);
    expect(loadDistAssets(dir).locales).toEqual(manifest.locales!);

    // A locales entry naming a file the manifest does not list is a corrupt dist.
    const path = join(dir, "manifest.json");
    const edited = JSON.parse(readFileSync(path, "utf8")) as {
      locales: Record<string, string>;
    };
    edited.locales.de = "locale.de-00000000.js";
    writeFileSync(path, JSON.stringify(edited));
    expect(() => loadDistAssets(dir)).toThrow(/a bad locales entry/);
  });
});
