/**
 * `mountSecurityUi` (embedding.md §2, §5 to §8) in the DOM: its root inside
 * the host's element, shell `"none"` by default with the scope picker kept,
 * the host's headers on every call (the live stream's too), the host's
 * `fetch` and `encryptor` (every call through them, the live stream and the
 * audit export included), `onNavigate`, and teardown under the
 * {@link HandleLedger}, with its negative control.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import type { mountSecurityUi as DeclaredSecurity } from "../../../lib/security/mount";
import { securitySectionLabels } from "../../../lib/security/browser/sections";
import { afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { HandleLedger, nativeSleep } from "../../harness/handleLedger";
import {
  act,
  cleanup,
  fireEvent,
  LOADED,
  render,
  setupDom,
  waitFor,
  within,
} from "./dom";
import type { MockHandler, MockReply } from "./mockApi";
import { defaultRoutes, mockApi, problem } from "./mockApi";

setupDom();

/** Loaded after the DOM exists: react-dom decides at evaluation whether one does. */
const { mountConfig, mountSecurityApp } =
  await import("../../../app/security/mountApp");
const { mountSecurityUi } = await import("../../../app/security/mount");

beforeAll(() => {
  render(<div />);
  cleanup();
});

/** Undoes what a test set up. */
const undo: (() => void)[] = [];
afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
});

/** A `fetch` as the clients call it. */
type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** Serves the fake API through the global `fetch` the mount sends with, optionally through `wrap`. */
function serveApi(
  wrap: (fetch: Fetch) => Fetch = (inner) => inner,
  routes: Record<string, MockHandler | MockReply> = {},
) {
  const api = mockApi("/security/api", { ...defaultRoutes(), ...routes });
  const served = wrap((input, init) => api.fetch(input, init));
  const spy = spyOn(globalThis, "fetch").mockImplementation(
    served as unknown as typeof fetch,
  );
  undo.push(() => spy.mockRestore());
  return api;
}

/** A host element in the page. */
function hostElement(): HTMLElement {
  const element = document.createElement("section");
  document.body.append(element);
  undo.push(() => element.remove());
  return element;
}

/** Mounts with no retries and the live stream as the options say. */
function mount(
  element: HTMLElement,
  options: Record<string, unknown> = {},
  live = false,
): MountedUi {
  let ui: MountedUi | undefined;
  act(() => {
    ui = mountSecurityApp(
      element,
      { apiBase: "/security/api", basePath: "/security", ...options },
      { retry: false, live: { disabled: !live }, storage: null },
    );
  });
  return ui!;
}

describe("mountSecurityUi", () => {
  it('renders in its own root, shell "none" keeping the scope picker', async () => {
    serveApi();
    const element = hostElement();
    const ui = mount(element);
    const root = element.querySelector<HTMLElement>(
      '[data-bun-ui="security"]',
    )!;
    await within(root).findByTestId("analytics", {}, LOADED);
    expect(within(root).getByTestId("app-bar")).toBeTruthy();
    expect(within(root).getByTestId("scope-picker")).toBeTruthy();
    expect(within(root).queryAllByTestId("nav"), "side navs").toHaveLength(0);
    act(() => ui.unmount());
    expect(element.children, "the host's children").toHaveLength(0);
  });

  it("sends the host's headers and credentials on every call", async () => {
    const api = serveApi();
    const element = hostElement();
    const ui = mount(element, {
      headers: () => ({ authorization: "Bearer s" }),
      credentials: "include",
    });
    const root = element.querySelector<HTMLElement>(
      '[data-bun-ui="security"]',
    )!;
    await within(root).findByTestId("analytics", {}, LOADED);
    expect(api.calls.length).toBeGreaterThan(0);
    for (const call of api.calls) {
      expect(call.headers.get("authorization")).toBe("Bearer s");
      expect(
        call.headers.get("x-bun-security-csrf") === null ||
          call.method !== "GET",
      ).toBe(true);
    }
    act(() => ui.unmount());
  });

  it("hands its navigations to onNavigate", async () => {
    serveApi();
    const calls: string[] = [];
    const element = hostElement();
    const ui = mount(element, {
      shell: "tabs",
      onNavigate: (path: string) => calls.push(path),
    });
    const root = element.querySelector<HTMLElement>(
      '[data-bun-ui="security"]',
    )!;
    const tabs = await within(root).findByTestId("section-tabs", {}, LOADED);
    act(() => within(tabs).getByRole("link", { name: "Bans" }).click());
    expect(calls).toEqual(["/security/bans"]);
    expect(window.location.pathname).toBe("/security");
    act(() => ui.unmount());
  });
});

/** Makes the page's `fetch` fail the test if anything calls it; returns the spy. */
function refusePageFetch() {
  const spy = spyOn(globalThis, "fetch").mockImplementation((() =>
    Promise.reject(
      new Error("the page's fetch was called"),
    )) as unknown as typeof fetch);
  undo.push(() => spy.mockRestore());
  return spy;
}

/** The routes the tests below add: an audit log to export, and a live stream that says it subscribed. */
const MORE_ROUTES: Record<string, MockHandler | MockReply> = {
  "GET /audit": { body: { items: [] } },
  "GET /audit/checkpoints": { body: { items: [] } },
  "GET /audit/export": () =>
    new Response('{"n":1}\n', {
      headers: { "content-type": "application/x-ndjson" },
    }),
  "GET /live": () =>
    new Response('event: subscribed\ndata: {"at":"e1:0"}\n\n', {
      headers: { "content-type": "text/event-stream" },
    }),
};

/** Keeps the audit export's download from navigating happy-dom's window away. */
function catchDownloads(): void {
  const created = spyOn(URL, "createObjectURL").mockImplementation(
    () => "blob:audit",
  );
  const revoked = spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const clicked = spyOn(
    HTMLAnchorElement.prototype,
    "click",
  ).mockImplementation(() => {});
  undo.push(() => {
    created.mockRestore();
    revoked.mockRestore();
    clicked.mockRestore();
  });
}

/** Opens the audit screen of a mounted UI and exports its log; resolves once the export is reported. */
async function exportAudit(ui: MountedUi, root: HTMLElement): Promise<void> {
  await act(async () => {
    ui.navigate("/audit");
    await nativeSleep(20);
  });
  fireEvent.click(await within(root).findByTestId("audit-export", {}, LOADED));
  expect(
    (await within(root).findByTestId("audit-export-outcome", {}, LOADED))
      .textContent,
  ).toContain("Exported 1 entry");
}

describe("a mounted security UI's fetch and encryptor", () => {
  it("send every call through the host's fetch, the live stream and the audit export included, none through the page's", async () => {
    const api = mockApi("/security/api", {
      ...defaultRoutes(),
      ...MORE_ROUTES,
    });
    const pageFetch = refusePageFetch();
    catchDownloads();
    const seen: string[] = [];
    const element = hostElement();
    const ui = mount(
      element,
      {
        headers: () => ({ authorization: "Bearer s" }),
        fetch: (input: string, init: RequestInit) => {
          seen.push(
            `${init.method ?? "GET"} ${new URL(input, "http://x").pathname}`,
          );
          return api.fetch(input, init);
        },
      },
      true,
    );
    undo.push(() => act(() => ui.unmount()));
    const root = element.querySelector<HTMLElement>(
      '[data-bun-ui="security"]',
    )!;
    await within(root).findByTestId("analytics", {}, LOADED);
    await waitFor(() => expect(seen).toContain("GET /security/api/live"));
    await act(async () => {
      ui.navigate("/bans");
      await nativeSleep(20);
    });
    await within(root).findByTestId("bans", {}, LOADED);
    await exportAudit(ui, root);
    expect(pageFetch).not.toHaveBeenCalled();
    expect(seen).toContain("GET /security/api/meta");
    expect(seen).toContain("GET /security/api/bans");
    expect(seen).toContain("GET /security/api/audit/export");
    expect(seen).toHaveLength(api.calls.length);
    for (const call of api.calls)
      expect(call.headers.get("authorization")).toBe("Bearer s");
  });

  it("with an encryptor, send every call through what it loads, once, and then through the host's fetch", async () => {
    const api = mockApi("/security/api", {
      ...defaultRoutes(),
      ...MORE_ROUTES,
    });
    const pageFetch = refusePageFetch();
    catchDownloads();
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
    const element = hostElement();
    const ui = mount(
      element,
      {
        encryptor,
        fetch: (input: string, init: RequestInit) =>
          api.fetch(input, {
            ...init,
            // The fake mock reads a string body; the sealed one is bytes.
            body:
              init.body instanceof Uint8Array
                ? new TextDecoder().decode(init.body)
                : init.body,
          }),
      },
      true,
    );
    undo.push(() => act(() => ui.unmount()));
    const root = element.querySelector<HTMLElement>(
      '[data-bun-ui="security"]',
    )!;
    await within(root).findByTestId("analytics", {}, LOADED);
    await waitFor(() =>
      expect(api.calls.map((call) => call.path)).toContain("/live"),
    );
    await exportAudit(ui, root);
    expect(pageFetch).not.toHaveBeenCalled();
    expect(loads).toHaveLength(1);
    expect(api.calls.length).toBeGreaterThan(3);
    for (const call of api.calls)
      expect(call.headers.get("x-sealed")).toBe("1");
  });

  it("negative control: without them, the page's fetch sends every call", async () => {
    const api = serveApi(undefined, MORE_ROUTES);
    const element = hostElement();
    const ui = mount(element, {}, true);
    undo.push(() => act(() => ui.unmount()));
    const root = element.querySelector<HTMLElement>(
      '[data-bun-ui="security"]',
    )!;
    await within(root).findByTestId("analytics", {}, LOADED);
    await waitFor(() =>
      expect(api.calls.map((call) => call.path)).toContain("/live"),
    );
    for (const call of api.calls)
      expect(call.headers.get("x-sealed"), "the x-sealed header").toBeNull();
  });
});

describe("a mounted security UI leaves nothing behind", () => {
  it("live on, across its sections: every handle closes on unmount", async () => {
    const ledger = new HandleLedger();
    ledger.install();
    undo.push(() => {
      ledger.disposeAll();
      ledger.uninstall();
    });
    serveApi((inner) => ledger.trackFetch(inner));
    const element = hostElement();
    ledger.trackListeners(element, "host");
    const ui = mount(element, { shell: "full" }, true);
    const root = element.querySelector<HTMLElement>(
      '[data-bun-ui="security"]',
    )!;
    await within(root).findByTestId("analytics", {}, LOADED);
    for (const path of ["/bans", "/events", "/audit", "/"]) {
      await act(async () => {
        ui.navigate(path);
        await nativeSleep(20);
      });
    }
    expect(ledger.opened("fetch").length).toBeGreaterThan(0);
    // Negative control: still mounted, so something is open.
    expect(() => ledger.assertNoneOpen()).toThrow("outlived the unmount");
    await act(async () => {
      ui.unmount();
      await nativeSleep(20);
    });
    await act(async () => {
      await nativeSleep(20);
    });
    ledger.assertNoneOpen();
  });
});

/** An idle session's answer, active or locked. */
function idleSession(state: "active" | "locked"): MockReply {
  return {
    body: {
      operatorId: "op",
      idle: {
        state,
        timeoutMs: 900_000,
        remainingMs: state === "active" ? 600_000 : 0,
        warnBeforeMs: 60_000,
        activity: ["pointer", "keyboard", "scroll", "navigation"],
        onExpire: "lock",
        unlockWith: "password",
      },
    },
  };
}

describe("a mounted security UI's idle timeout", () => {
  it("sits inside the mount root; locked, it replaces the UI only and leaves the host's page and address bar alone", async () => {
    let locked = false;
    // Once locked, the API refuses every call but the session's own.
    serveApi(
      (inner) => (input, init) =>
        locked && !/\/session(?:\/|$)/.test(new URL(input, "http://x").pathname)
          ? Promise.resolve(
              Response.json(problem(401, "session_locked").body, {
                status: 401,
              }),
            )
          : inner(input, init),
      { "GET /session": () => idleSession(locked ? "locked" : "active") },
    );
    const host = hostElement();
    const beside = document.createElement("p");
    beside.textContent = "The host's own content";
    document.body.append(beside);
    undo.push(() => beside.remove());
    window.history.replaceState(null, "", "/security/bans?q=203.0.113.7");
    const ui = mount(host);
    const root = host.querySelector<HTMLElement>('[data-bun-ui="security"]')!;
    await within(root).findByTestId("app-bar", {}, LOADED);
    // Every part of the guard is inside the root, the popup's <dialog> too.
    expect(root.querySelector(".idle-guard")).not.toBeNull();
    expect(
      root.contains(document.querySelector("[data-testid=idle-warning]")),
    ).toBe(true);
    locked = true;
    await act(async () => {
      ui.navigate("/audit?q=other");
      await Bun.sleep(10);
    });
    const lock = await within(root).findByTestId("idle-lock", {}, LOADED);
    // The lock is a section of the host's page, not its <main>.
    expect(lock.tagName).toBe("SECTION");
    expect(root.querySelector("main"), "a <main> in the mount").toBeNull();
    expect(beside.isConnected).toBe(true);
    // The host owns the address bar: its query stays.
    expect(window.location.search).toBe("?q=other");
    expect(window.location.pathname).toBe("/security/audit");
    await act(async () => {
      ui.unmount();
      await Bun.sleep(10);
    });
  });

  it("activity anywhere on the host's page counts", async () => {
    const api = serveApi(undefined, {
      "GET /session": idleSession("active"),
      "POST /session/activity": idleSession("active"),
    });
    const host = hostElement();
    const outside = document.createElement("button");
    document.body.append(outside);
    undo.push(() => outside.remove());
    const ui = mount(host);
    const root = host.querySelector<HTMLElement>('[data-bun-ui="security"]')!;
    await within(root).findByTestId("app-bar", {}, LOADED);
    fireEvent.pointerDown(outside);
    await waitFor(() =>
      expect(
        api.calls.filter((call) => call.path === "/session/activity"),
      ).toHaveLength(1),
    );
    await act(async () => {
      ui.unmount();
      await Bun.sleep(10);
    });
  });

  it("with the timeout on: its listeners, timers and requests close on unmount", async () => {
    const ledger = new HandleLedger();
    ledger.install();
    undo.push(() => {
      ledger.disposeAll();
      ledger.uninstall();
    });
    serveApi((inner) => ledger.trackFetch(inner), {
      "GET /session": idleSession("active"),
    });
    const element = hostElement();
    ledger.trackListeners(element, "host");
    const ui = mount(element, { shell: "full" });
    const root = element.querySelector<HTMLElement>(
      '[data-bun-ui="security"]',
    )!;
    await within(root).findByTestId("analytics", {}, LOADED);
    // Across its sections: each navigation reports activity, which this
    // fake API answers with a 404 (no session here), a change of identity
    // that drops the cache; that once orphaned queries whose timers
    // outlived the unmount.
    for (const path of ["/bans", "/events", "/audit", "/"]) {
      await act(async () => {
        ui.navigate(path);
        await nativeSleep(20);
      });
    }
    // The tracker listens on the document for the setting's kinds.
    expect(
      ledger.opened("listener", (handle) =>
        /document (?:pointerdown|keydown|wheel)/.test(handle.detail),
      ).length > 0,
    ).toBe(true);
    expect(() => ledger.assertNoneOpen()).toThrow("outlived the unmount");
    await act(async () => {
      ui.unmount();
      await nativeSleep(20);
    });
    await act(async () => {
      await nativeSleep(20);
    });
    ledger.assertNoneOpen();
  });
});

describe("the published declaration", () => {
  it("checks idleText as securityUi() does, with a TypeError", () => {
    const element = document.createElement("div");
    document.body.append(element);
    const base = { apiBase: "/security/api", basePath: "/host" };
    expect(() =>
      mountSecurityUi(element, { ...base, idleText: { lockTitle: " " } }),
    ).toThrow(
      new TypeError(
        "mountSecurityUi: idleText.lockTitle must be a non-empty string",
      ),
    );
    expect(() =>
      mountSecurityUi(element, {
        ...base,
        idleText: { title: "x" } as never,
      }),
    ).toThrow(TypeError);
    expect(() =>
      mountSecurityUi(element, {
        ...base,
        idleText: { warningTitle: "Still with us?" },
        messages: { fr: { "kit.idle.warningTitle": "Toujours là ?" } },
      }),
    ).toThrow(
      new TypeError(
        'mountSecurityUi: idleText.warningTitle and messages["fr"]["kit.idle.warningTitle"] are both set: keep one (idleText is deprecated; messages takes the sentence per language)',
      ),
    );
    expect(element.children.length).toBe(0);
    element.remove();
  });

  it("warns once that idleText is deprecated, naming the messages keys", () => {
    serveApi();
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    undo.push(() => warn.mockRestore());
    const ui = mount(hostElement(), {
      idleText: { signedOut: "Signed out of {app}." },
    });
    act(() => ui.unmount());
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      'mountSecurityUi: idleText is deprecated and will be removed in 5.0: give the same sentences in messages, per language, under "kit.idle.signedOut" (and "kit.idle.signedOutNoActivity", shown before the timeout is known, without {duration})',
    ]);
  });

  it("refuses csrfHeader false, since the security API always checks one, and a bad unauthorized, mounting nothing", () => {
    const element = document.createElement("div");
    document.body.append(element);
    const base = { apiBase: "/security/api", basePath: "/host" };
    expect(() =>
      mountSecurityUi(element, { ...base, csrfHeader: false }),
    ).toThrow(
      new TypeError(
        "mountSecurityUi: csrfHeader cannot be false: the security API checks a CSRF header on every change, so the UI always sends one",
      ),
    );
    expect(() =>
      mountSecurityUi(element, {
        ...base,
        unauthorized: { redirectTo: "/login", statuses: [] },
      }),
    ).toThrow(TypeError);
    expect(element.children.length).toBe(0);
    element.remove();
  });

  it("resolves unauthorized with the server's defaults, and lower-cases csrfHeader", () => {
    const config = mountConfig(
      {
        apiBase: "/security/api",
        basePath: "/host",
        csrfHeader: "X-Csrf",
        unauthorized: { redirectTo: "/login" },
      },
      "none",
    );
    expect(config.csrfHeader).toBe("x-csrf");
    expect(config.unauthorized).toEqual({
      redirectTo: "/login",
      returnParam: "returnTo",
      statuses: [401],
    });
  });

  it("takes sections as securityUi() does, refusing a bad one with a TypeError before mounting", () => {
    const base = { apiBase: "/security/api", basePath: "/host" };
    const config = mountConfig({ ...base, sections: { audit: false } }, "none");
    expect(config.sections?.audit).toBe(false);
    expect(config.sections?.bans).toBe(true);
    const element = document.createElement("div");
    document.body.append(element);
    expect(() =>
      mountSecurityUi(element, {
        ...base,
        sections: { audit: "off" as unknown as boolean },
      }),
    ).toThrow(
      new TypeError("mountSecurityUi: sections.audit must be a boolean"),
    );
    expect(element.children.length).toBe(0);
    element.remove();
  });

  it("is the entry's own type (lib/security/mount.ts)", () => {
    const declared: typeof DeclaredSecurity = mountSecurityUi;
    expect(declared).toBe(mountSecurityUi);
    // Negative control: a function of another shape is refused.
    // @ts-expect-error the declaration takes (element, options) and returns MountedUi
    const wrong: typeof DeclaredSecurity = (element: string) => element;
    expect(typeof wrong).toBe("function");
  });
});

describe("the host's side menu", () => {
  const FR = {
    "security.sections.bans": "Bannissements",
    "security.sections.api": "Référence de l'API",
  };

  it("is told each section's name in the language shown, the same as sectionLabels() and securitySectionLabels()", async () => {
    serveApi();
    const element = hostElement();
    const told: Readonly<Record<string, string>>[] = [];
    const locales: string[] = [];
    let ui: ReturnType<typeof mountSecurityApp> | undefined;
    await act(async () => {
      ui = mountSecurityApp(
        element,
        {
          apiBase: "/security/api",
          basePath: "/security",
          locale: "fr",
          messages: { fr: FR },
          onSectionLabels: (labels) => told.push(labels),
          onLocaleChange: (locale) => locales.push(locale),
        },
        { retry: false, live: { disabled: true }, storage: null },
      );
    });
    const root = element.querySelector<HTMLElement>(
      '[data-bun-ui="security"]',
    )!;
    await within(root).findByTestId("analytics", {}, LOADED);
    await waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]).toEqual(securitySectionLabels(FR));
    expect(told[0]).toMatchObject({
      analytics: "Analytics",
      bans: "Bannissements",
      api: "Référence de l'API",
    });
    expect(ui!.sectionLabels()).toEqual(told[0]!);
    expect(locales).toEqual(["fr"]);
    act(() => ui!.unmount());
  });
});
