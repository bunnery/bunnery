/**
 * The docs viewer under each `shell` (embedding.md §12 item 8): `"tabs"`
 * names the one `DOCS_SECTIONS` entry matching the document in the kit's
 * compact bar; `"full"` (as before) and `"none"` draw no frame. And the
 * config check: a missing `shell` (@bunnery/common's mirrored config, an older
 * shell) is `"full"`, a bad one is refused.
 */
import { describe, expect, it } from "bun:test";
import { DocsUiConfigError, parseDocsUiConfig } from "../../../app/docs/config";
import { docsSectionAt } from "../../../app/docs/layout/sections";
import { DOCS_SECTIONS } from "../../../lib/docs/browser/sections";
import { LOADED } from "../../harness/dom";
import { page, setupDom, waitFor, within } from "./dom";
import { renderViewer, viewerConfig } from "./renderViewer";

setupDom();

/** A one-operation OpenAPI 3.1 document. */
const OPENAPI = {
  openapi: "3.1.0",
  info: { title: "Shop", version: "1" },
  paths: {
    "/orders": {
      get: {
        operationId: "listOrders",
        responses: { 200: { description: "OK" } },
      },
    },
  },
};

/** A one-channel AsyncAPI 3.0 document. */
const ASYNCAPI = {
  asyncapi: "3.0.0",
  info: { title: "Shop events", version: "1" },
  channels: { orders: { address: "orders" } },
};

/** The tab labels, once the viewer shows its bar. */
async function tabLabels(): Promise<string[]> {
  const tabs = await page().findByTestId("section-tabs", {}, LOADED);
  return within(tabs)
    .getAllByRole("link")
    .map((link) => link.textContent ?? "");
}

describe("DOCS_SECTIONS", () => {
  it("is HTTP API and WebSocket API, neither needing a permission", () => {
    expect(DOCS_SECTIONS).toEqual([
      { id: "http", label: "HTTP API", path: "/http", needs: null },
      { id: "ws", label: "WebSocket API", path: "/ws", needs: null },
    ]);
  });

  it("names the section a path is in, none at the landing", () => {
    expect(docsSectionAt("/http")?.id).toBe("http");
    expect(docsSectionAt("/http/listOrders")?.id).toBe("http");
    expect(docsSectionAt("/ws/orders")?.id).toBe("ws");
    expect(docsSectionAt("/")).toBeNull();
    expect(docsSectionAt("/httpx")).toBeNull();
    expect(docsSectionAt(null)).toBeNull();
  });
});

describe("shell", () => {
  it('"tabs" shows only the HTTP API for an OpenAPI document', async () => {
    await renderViewer({ document: OPENAPI, config: { shell: "tabs" } });
    expect(await tabLabels()).toEqual(["HTTP API"]);
  });

  it('"tabs" shows only the WebSocket API for an AsyncAPI document', async () => {
    await renderViewer({ document: ASYNCAPI, config: { shell: "tabs" } });
    expect(await tabLabels()).toEqual(["WebSocket API"]);
  });

  it('"full" and "none" draw no bar (the viewer has no header)', async () => {
    for (const shell of ["full", "none"] as const) {
      const { unmount } = await renderViewer({
        document: OPENAPI,
        config: { shell },
      });
      // Loaded: the landing sent the OpenAPI document to its section.
      await waitFor(
        () => expect(window.location.pathname).toBe("/docs/http"),
        LOADED,
      );
      expect(
        page().queryAllByTestId("app-bar"),
        `bars under ${shell}`,
      ).toHaveLength(0);
      unmount();
    }
  });
});

describe("parseDocsUiConfig: shell", () => {
  it("takes a missing shell as full, keeps a valid one, refuses a bad one", () => {
    const { shell: _chrome, ...without } = viewerConfig();
    expect(parseDocsUiConfig(without).shell).toBe("full");
    expect(parseDocsUiConfig(viewerConfig({ shell: "tabs" })).shell).toBe(
      "tabs",
    );
    for (const bad of [null, "header", 1]) {
      expect(() =>
        parseDocsUiConfig({ ...viewerConfig(), shell: bad }),
      ).toThrow(DocsUiConfigError);
    }
  });
});

describe("the brand option", () => {
  /** A brand as the server hands it on. */
  const BRAND = {
    name: "Acme",
    logo: "/brand/logo.svg",
    logoDark: null,
    homeUrl: "https://acme.example/",
  };

  it('"full": one header row, the brand then the viewer\'s title', async () => {
    await renderViewer({ document: OPENAPI, config: { brand: BRAND } });
    const header = await page().findByTestId("docs-brand", {}, LOADED);
    expect(header.tagName).toBe("HEADER");
    const mark = within(header).getByTestId("brand");
    expect(mark.getAttribute("href")).toBe("https://acme.example/");
    expect(mark.textContent).toBe("Acme");
    expect(header.textContent).toBe(`Acme${viewerConfig().title}`);
  });

  it('"tabs": the brand first in the bar, before the section', async () => {
    await renderViewer({
      document: OPENAPI,
      config: { shell: "tabs", brand: BRAND },
    });
    expect(await tabLabels()).toEqual(["HTTP API"]);
    const bar = page().getByTestId("app-bar");
    expect(bar.firstElementChild).toBe(within(bar).getByTestId("brand"));
    expect(page().queryAllByTestId("docs-brand"), "header rows").toHaveLength(
      0,
    );
  });

  it('"none", and no brand at all (control): no header row and no brand', async () => {
    for (const config of [{ shell: "none" as const, brand: BRAND }, {}]) {
      const { unmount } = await renderViewer({ document: OPENAPI, config });
      await waitFor(
        () => expect(window.location.pathname).toBe("/docs/http"),
        LOADED,
      );
      expect(page().queryAllByTestId("docs-brand"), "header rows").toHaveLength(
        0,
      );
      expect(page().queryAllByTestId("brand"), "brands").toHaveLength(0);
      unmount();
    }
  });
});

describe("parseDocsUiConfig: brand", () => {
  it("takes a missing brand as none, keeps a valid one, refuses a bad one", () => {
    const { brand: _brand, ...without } = viewerConfig();
    expect(parseDocsUiConfig(without).brand).toBeNull();
    for (const bad of ["Acme", { logo: "/l.svg" }]) {
      expect(() =>
        parseDocsUiConfig({ ...viewerConfig(), brand: bad }),
      ).toThrow(DocsUiConfigError);
    }
  });
});

describe("parseDocsUiConfig: i18n and unknown fields", () => {
  /** The language options as the server resolves them. */
  const i18n = {
    option: "auto",
    locale: "fr",
    dir: "ltr",
    fallbackLocale: "en",
    locales: ["en", "fr"],
    messages: { fr: { "docs.title": "Documentation" } },
    messagesPath: null,
  } as const;

  it("keeps resolved language options, and none when absent (the control)", () => {
    expect(parseDocsUiConfig({ ...viewerConfig(), i18n }).i18n).toEqual(i18n);
    const { i18n: _none, ...without } = viewerConfig();
    expect("i18n" in parseDocsUiConfig(without)).toBe(false);
  });

  for (const bad of [
    "fr",
    { ...i18n, dir: "up" },
    { ...i18n, locales: "en" },
    { ...i18n, messages: { fr: { "docs.title": 1 } } },
  ]) {
    it(`refuses malformed language options (${JSON.stringify(bad)})`, () => {
      expect(() => parseDocsUiConfig({ ...viewerConfig(), i18n: bad })).toThrow(
        `The UI configuration's "i18n" must be { option, locale, dir, fallbackLocale, locales, messages, messagesPath }.`,
      );
    });
  }

  it("leaves out a field the configuration does not have", () => {
    const parsed = parseDocsUiConfig({ ...viewerConfig(), surprise: true });
    expect("surprise" in parsed).toBe(false);
  });
});
