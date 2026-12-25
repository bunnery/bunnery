/**
 * The docs viewer's own words come from its catalogues: a host's `messages`
 * for the locale shown replace them on the HTTP and WebSocket references,
 * the text the models write (the sidebar's groups, where the subprotocol
 * was read from, a limit's units) and the locale's numbers included; a
 * pseudo-locale switches the page to right-to-left. The negative control
 * mounts the same viewer without language options: it stays English.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
  spyOn,
} from "bun:test";
import { LOADED } from "../../harness/dom";
import { wsFixture } from "./docs/ws/fixtures";
import { act, cleanup, render, setupDom, within } from "./dom";

setupDom();

/** Loaded after the DOM exists: react-dom decides at evaluation whether one does. */
const { mountDocsApp } = await import("../../../app/docs/mountApp");

beforeAll(() => {
  render(<div />);
  cleanup();
});

/** A two-operation OpenAPI 3.1 document. */
const OPENAPI = {
  openapi: "3.1.0",
  info: { title: "Shop", version: "1" },
  paths: {
    "/orders": {
      get: {
        operationId: "listOrders",
        summary: "List the orders",
        parameters: [
          { name: "limit", in: "query", schema: { type: "integer" } },
        ],
        responses: { 200: { description: "OK" } },
      },
      post: {
        operationId: "createOrder",
        summary: "Create an order",
        responses: { 201: { description: "Created" } },
      },
    },
  },
};

/** French for some of the viewer's keys; the rest fall back to English. */
const FRENCH: Readonly<Record<string, string>> = {
  "docs.http.page.kind": "API HTTP",
  "docs.http.page.openapiVersion": "OpenAPI {version} (document)",
  "docs.http.sidebar.count":
    "{count, plural, one {# opération} other {# opérations}}",
  "docs.http.sidebar.searchPlaceholder": "Chemin, id, résumé",
  "docs.http.operation.parameters": "Paramètres",
  "docs.http.tryIt.title": "Essayer",
  "docs.ws.panels.server": "Serveur",
  "docs.ws.panels.limits": "Limites",
  "docs.ws.model.groupChannels": "Canaux",
  "docs.ws.model.fromServer": "depuis servers.{server} ({key})",
  "docs.ws.format.bytesScaled":
    "{value, number} octets ({scaled, number} {unit})",
};

/** Undoes what a test set up. */
const undo: (() => void)[] = [];
afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
});

/** Serves `document` through the global `fetch`. */
function serve(document: unknown) {
  const spy = spyOn(globalThis, "fetch").mockImplementation(
    (async () =>
      new Response(JSON.stringify(document), {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch,
  );
  undo.push(() => spy.mockRestore());
}

/** Mounts the viewer at `/docs<path>` in a host element, with no retries. */
function mount(path: string, options: Record<string, unknown> = {}): MountedUi {
  const element = document.createElement("section");
  document.body.append(element);
  window.history.replaceState(null, "", `/docs${path}`);
  let ui: MountedUi | undefined;
  act(() => {
    ui = mountDocsApp(
      element,
      { documentUrl: "/docs/document.json", basePath: "/docs", ...options },
      { retry: false },
    );
  });
  undo.push(() => {
    act(() => ui!.unmount());
    element.remove();
  });
  return ui!;
}

/** The viewer's root. */
function root(): HTMLElement {
  return document.querySelector<HTMLElement>('[data-bun-ui="docs"]')!;
}

/** Waits, on real timers, until the root's language is `lang` (a switch loads its chunk). */
async function untilLang(lang: string): Promise<void> {
  jest.useRealTimers();
  for (let tries = 0; tries < 200; tries++) {
    if (root().lang === lang) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

describe("the docs viewer's language", () => {
  it("shows the HTTP reference in the host's French, plural forms included; a key left out stays English", async () => {
    serve(OPENAPI);
    mount("/http", { locale: "fr", messages: { fr: FRENCH } });
    await within(root()).findAllByText("API HTTP", {}, LOADED);
    expect(root().lang).toBe("fr");
    expect(within(root()).getAllByText("2 opérations").length).toBeGreaterThan(
      0,
    );
    expect(root().textContent).toContain("OpenAPI 3.1.0 (document)");
    expect(
      within(root()).getByPlaceholderText("Chemin, id, résumé"),
    ).toBeDefined();
    expect(root().textContent).toContain(
      "Paths below are relative to the server.",
    );
  });

  it("an operation's headings and its try-it panel follow the locale", async () => {
    serve(OPENAPI);
    mount("/http/listOrders", { locale: "fr", messages: { fr: FRENCH } });
    await within(root()).findAllByText("Paramètres", {}, LOADED);
    expect(within(root()).getAllByText("Essayer").length).toBeGreaterThan(0);
  });

  it("the WebSocket reference and the words its model writes follow the locale", async () => {
    serve(wsFixture("both"));
    mount("/ws", { locale: "fr", messages: { fr: FRENCH } });
    await within(root()).findAllByText("Serveur", {}, LOADED);
    expect(within(root()).getAllByText("Canaux").length).toBeGreaterThan(0);
    expect(
      within(root()).getByTestId("ws-subprotocol-source").textContent,
    ).toBe("depuis servers.api (x-bun-jobs-subprotocol)");
  });

  it("a limit's units and numbers are the locale's", async () => {
    serve(wsFixture("both"));
    mount("/ws/channel-connection", {
      locale: "fr",
      messages: { fr: FRENCH },
    });
    const limit = await within(root()).findByTestId(
      "ws-limit-maxMessageBytes",
      {},
      LOADED,
    );
    const bytes = new Intl.NumberFormat("fr").format(16_384);
    expect(limit.textContent).toContain(`${bytes} octets (16 KiB)`);
  });

  it("switches to the right-to-left test language and back", async () => {
    serve(OPENAPI);
    const ui = mount("/http", { locales: ["en", "ar-XB"] });
    await within(root()).findAllByText("HTTP API", {}, LOADED);
    expect(root().dir).toBe("ltr");
    await act(async () => {
      ui.setLocale("ar-XB");
    });
    await untilLang("ar-XB");
    expect(root().lang).toBe("ar-XB");
    expect(root().dir).toBe("rtl");
    // ar-XB is the English shown right to left, each message in a
    // right-to-left override.
    expect(root().textContent).toContain("\u202EHTTP API\u202C");
    await act(async () => {
      ui.setLocale("auto");
    });
    await untilLang("en");
    expect(root().dir).toBe("ltr");
    expect(root().textContent).not.toContain("\u202E");
  });

  it("negative control: without language options the viewer stays English", async () => {
    serve(OPENAPI);
    mount("/http");
    await within(root()).findAllByText("HTTP API", {}, LOADED);
    expect(root().lang).toBe("en");
    expect(within(root()).getAllByText("2 operations").length).toBeGreaterThan(
      0,
    );
    expect(within(root()).queryByText("2 opérations")).toBeNull();
  });
});
