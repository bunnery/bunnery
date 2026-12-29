/**
 * `mountDocsUi` (embedding.md §2, §5 to §8) in the DOM: its root inside the
 * host's element, the document through the host's headers, `fetch` and
 * `encryptor`, its redirect to
 * the document's section under `onNavigate`, and teardown under the
 * {@link HandleLedger}, with its negative control.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import type { mountDocsUi as DeclaredDocs } from "../../../lib/docs/mount";
import { docsSectionLabels } from "../../../lib/docs/browser/sections";
import { afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { HandleLedger, nativeSleep } from "../../harness/handleLedger";
import { LOADED } from "../../harness/dom";
import {
  act,
  cleanup,
  fireEvent,
  render,
  setupDom,
  waitFor,
  within,
} from "./dom";

setupDom();

/** Loaded after the DOM exists: react-dom decides at evaluation whether one does. */
const { mountConfig, mountDocsApp } =
  await import("../../../app/docs/mountApp");
const { mountDocsUi } = await import("../../../app/docs/mount");

beforeAll(() => {
  render(<div />);
  cleanup();
});

/** A one-operation OpenAPI 3.1 document. */
const DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "Shop", version: "1" },
  paths: {
    "/orders": {
      get: {
        operationId: "listOrders",
        summary: "List the orders",
        responses: { 200: { description: "OK" } },
      },
    },
  },
};

/** Undoes what a test set up. */
const undo: (() => void)[] = [];
afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
});

/** The requests the document's server saw. */
let seen: { url: string; headers: Record<string, string> }[] = [];

/** Serves the document through the global `fetch`, optionally through `wrap`. */
function serve(
  wrap: (
    fetch: (input: string, init: RequestInit) => Promise<Response>,
  ) => (input: string, init: RequestInit) => Promise<Response> = (f) => f,
) {
  seen = [];
  const inner = async (input: string, init: RequestInit) => {
    seen.push({
      url: input,
      headers: (init.headers ?? {}) as Record<string, string>,
    });
    return new Response(JSON.stringify(DOCUMENT), {
      headers: { "content-type": "application/json" },
    });
  };
  const spy = spyOn(globalThis, "fetch").mockImplementation(
    wrap(inner) as unknown as typeof fetch,
  );
  undo.push(() => spy.mockRestore());
}

/** A host element in the page. */
function hostElement(): HTMLElement {
  const element = document.createElement("section");
  document.body.append(element);
  undo.push(() => element.remove());
  return element;
}

/** Mounts the viewer with no retries. */
function mount(
  element: HTMLElement,
  options: Record<string, unknown> = {},
): MountedUi {
  let ui: MountedUi | undefined;
  act(() => {
    ui = mountDocsApp(
      element,
      { documentUrl: "/docs/document.json", basePath: "/docs", ...options },
      { retry: false },
    );
  });
  return ui!;
}

describe("mountDocsUi", () => {
  it("renders the document in its own root, read with the host's headers", async () => {
    serve();
    const element = hostElement();
    const ui = mount(element, {
      headers: () => ({ authorization: "Bearer d" }),
    });
    const root = element.querySelector<HTMLElement>('[data-bun-ui="docs"]')!;
    await within(root).findAllByText(
      "List the orders",
      { exact: false },
      LOADED,
    );
    expect(seen[0].url).toBe("/docs/document.json");
    expect(seen[0].headers.authorization).toBe("Bearer d");
    act(() => ui.unmount());
    expect(element.children, "the host's children").toHaveLength(0);
  });

  it("reads the document through the host's fetch, and with an encryptor through what it loads", async () => {
    const pageFetch = spyOn(globalThis, "fetch").mockImplementation((() =>
      Promise.reject(
        new Error("the page's fetch was called"),
      )) as unknown as typeof fetch);
    undo.push(() => pageFetch.mockRestore());
    const hostCalls: { url: string; headers: Record<string, string> }[] = [];
    const hostFetch = (input: string, init: RequestInit) => {
      hostCalls.push({
        url: input,
        headers: (init.headers ?? {}) as Record<string, string>,
      });
      return Promise.resolve(
        new Response(JSON.stringify(DOCUMENT), {
          headers: { "content-type": "application/json" },
        }),
      );
    };
    const loads: unknown[] = [];
    const encryptor = {
      "~fetch": (options?: {
        fetch?: (request: Request) => Promise<Response>;
      }) => {
        loads.push(options);
        return Promise.resolve((input: string, init: RequestInit = {}) => {
          const headers = new Headers(init.headers);
          headers.set("x-sealed", "1");
          return options!.fetch!(
            new Request(new URL(input, "http://localhost").href, {
              ...init,
              headers,
            }),
          );
        });
      },
      "~channel": () => Promise.reject(new Error("no channel here")),
    };
    for (const options of [
      { fetch: hostFetch },
      { fetch: hostFetch, encryptor },
    ]) {
      hostCalls.length = 0;
      const element = hostElement();
      const ui = mount(element, options);
      undo.push(() => act(() => ui.unmount()));
      const root = element.querySelector<HTMLElement>('[data-bun-ui="docs"]')!;
      await within(root).findAllByText(
        "List the orders",
        { exact: false },
        LOADED,
      );
      expect(hostCalls.length).toBeGreaterThan(0);
      expect(new URL(hostCalls[0].url, "http://localhost").pathname).toBe(
        "/docs/document.json",
      );
      expect(hostCalls[0].headers["x-sealed"] ?? "plain").toBe(
        "encryptor" in options ? "1" : "plain",
      );
      act(() => ui.unmount());
    }
    expect(loads).toHaveLength(1);
    expect(pageFetch).not.toHaveBeenCalled();
  });

  describe("with an encryptor, the try-it requests", () => {
    /** A document whose `GET /sealed` is marked encrypted (when `marked`) and whose `GET /plain` is not. */
    const ledger = (marked: boolean) => ({
      openapi: "3.1.0",
      info: { title: "Ledger", version: "1" },
      paths: {
        "/sealed": {
          get: {
            operationId: "getSealed",
            summary: "The sealed entries",
            responses: { 200: { description: "OK" } },
            ...(marked
              ? {
                  "x-bunnery-encryption": {
                    mediaType: "application/vnd.bunnery.encrypted",
                  },
                }
              : {}),
          },
        },
        "/plain": {
          get: {
            operationId: "getPlain",
            summary: "The plain entries",
            responses: { 200: { description: "OK" } },
          },
        },
      },
    });

    /** Mounts over `document`, opens `operation`, sends its try-it, and answers how each request went: `[path, "sealed" | "plain"]`. */
    async function tryIt(
      document: ReturnType<typeof ledger>,
      operation: string,
    ): Promise<[string, string][]> {
      const calls: [string, string][] = [];
      const hostFetch = (input: string, init: RequestInit) => {
        const headers = (init.headers ?? {}) as Record<string, string>;
        const path = new URL(input, "http://localhost").pathname;
        calls.push([path, headers["x-sealed"] === "1" ? "sealed" : "plain"]);
        return Promise.resolve(
          Response.json(path === "/docs/document.json" ? document : []),
        );
      };
      // A stand-in encryptor: marks what it sends, so the host sees it.
      const encryptor = {
        "~fetch": (options?: {
          fetch?: (request: Request) => Promise<Response>;
        }) =>
          Promise.resolve((input: string, init: RequestInit = {}) => {
            const headers = new Headers(init.headers);
            headers.set("x-sealed", "1");
            return options!.fetch!(
              new Request(new URL(input, "http://localhost").href, {
                ...init,
                headers,
              }),
            );
          }),
        "~channel": () => Promise.reject(new Error("no channel here")),
      };
      const before = window.location.href;
      window.history.replaceState(null, "", `/docs/http/${operation}`);
      undo.push(() => window.history.replaceState(null, "", before));
      const element = hostElement();
      const ui = mount(element, { fetch: hostFetch, encryptor });
      undo.push(() => act(() => ui.unmount()));
      const root = element.querySelector<HTMLElement>('[data-bun-ui="docs"]')!;
      const panel = await within(root).findByTestId("tryit", {}, LOADED);
      fireEvent.click(within(panel).getByRole("button", { name: "Send GET" }));
      await within(root).findByTestId("tryit-result", {}, LOADED);
      return calls;
    }

    /** How the document's reads went (each way once, however often it is read), and the try-it requests. */
    const summary = (calls: [string, string][]) => ({
      document: [
        ...new Set(
          calls
            .filter(([path]) => path === "/docs/document.json")
            .map(([, how]) => how),
        ),
      ],
      tried: calls.filter(([path]) => path !== "/docs/document.json"),
    });

    it("seals the document's read and a marked operation's try-it", async () => {
      expect(summary(await tryIt(ledger(true), "getSealed"))).toEqual({
        document: ["sealed"],
        tried: [["/sealed", "sealed"]],
      });
    });

    it("sends an unmarked operation's try-it plain, as its route expects", async () => {
      expect(summary(await tryIt(ledger(true), "getPlain"))).toEqual({
        document: ["sealed"],
        tried: [["/plain", "plain"]],
      });
    });

    it("negative control: with the mark taken out of the document, the same operation goes plain", async () => {
      expect(summary(await tryIt(ledger(false), "getSealed"))).toEqual({
        document: ["sealed"],
        tried: [["/sealed", "plain"]],
      });
    });
  });

  it("hands its redirect to the document's section to onNavigate, as a replace", async () => {
    serve();
    const calls: [string, boolean][] = [];
    const element = hostElement();
    const ui = mount(element, {
      onNavigate: (path: string, { replace }: { replace: boolean }) =>
        calls.push([path, replace]),
    });
    await waitFor(() => expect(calls).toEqual([["/docs/http", true]]), {
      timeout: 3_000,
    });
    expect(window.location.pathname).toBe("/docs");
    act(() => ui.unmount());
  });

  it("leaves nothing behind on unmount (negative control: before it, the listeners are open)", async () => {
    const ledger = new HandleLedger();
    ledger.install();
    undo.push(() => {
      ledger.disposeAll();
      ledger.uninstall();
    });
    serve((inner) => ledger.trackFetch(inner));
    const element = hostElement();
    ledger.trackListeners(element, "host");
    const ui = mount(element);
    const root = element.querySelector<HTMLElement>('[data-bun-ui="docs"]')!;
    await within(root).findAllByText(
      "List the orders",
      { exact: false },
      LOADED,
    );
    expect(() => ledger.assertNoneOpen()).toThrow("listener window");
    await act(async () => {
      ui.unmount();
      await nativeSleep(20);
    });
    ledger.assertNoneOpen();
  });
});

describe("the published declaration", () => {
  it("resolves unauthorized with the server's defaults; csrfHeader false is none, a bad one a TypeError", () => {
    const config = mountConfig(
      {
        documentUrl: "/docs/document.json",
        basePath: "/docs",
        csrfHeader: false,
        unauthorized: { redirectTo: "/login", statuses: [403] },
      },
      "none",
    );
    expect(config.csrfHeader).toBeNull();
    expect(config.unauthorized).toEqual({
      redirectTo: "/login",
      returnParam: "returnTo",
      statuses: [403],
    });
    const element = hostElement();
    expect(() =>
      mountDocsUi(element, {
        documentUrl: "/docs/document.json",
        basePath: "/docs",
        csrfHeader: "",
      }),
    ).toThrow(
      new TypeError("mountDocsUi: csrfHeader must be a header name or false"),
    );
    expect(element.children.length).toBe(0);
  });

  it("is the entry's own type (lib/docs/mount.ts)", () => {
    const declared: typeof DeclaredDocs = mountDocsUi;
    expect(declared).toBe(mountDocsUi);
    // Negative control: a function of another shape is refused.
    // @ts-expect-error the declaration takes (element, options) and returns MountedUi
    const wrong: typeof DeclaredDocs = (element: string) => element;
    expect(typeof wrong).toBe("function");
  });
});

describe("the host's side menu", () => {
  const FR = { "docs.sections.http": "API HTTP" };

  it("is told each section's name in the language shown, as the tabs bar shows it", async () => {
    serve();
    const element = hostElement();
    const told: Readonly<Record<string, string>>[] = [];
    const locales: string[] = [];
    let ui: ReturnType<typeof mountDocsApp> | undefined;
    await act(async () => {
      ui = mountDocsApp(
        element,
        {
          documentUrl: "/docs/document.json",
          basePath: "/docs",
          shell: "tabs",
          locale: "fr",
          messages: { fr: FR },
          onSectionLabels: (labels) => told.push(labels),
          onLocaleChange: (locale) => locales.push(locale),
        },
        { retry: false },
      );
    });
    const root = element.querySelector<HTMLElement>('[data-bun-ui="docs"]')!;
    await within(root).findAllByText(
      "List the orders",
      { exact: false },
      LOADED,
    );
    await waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]).toEqual(docsSectionLabels(FR));
    expect(told[0]).toEqual({ http: "API HTTP", ws: "WebSocket API" });
    expect(ui!.sectionLabels()).toEqual(told[0]!);
    expect(locales).toEqual(["fr"]);
    // The tabs bar names the document's section in the language shown too.
    await waitFor(() =>
      expect(root.querySelector(".app-tab")?.textContent).toBe("API HTTP"),
    );
    act(() => ui!.unmount());
  });
});
