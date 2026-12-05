/**
 * `mountSecurityUi` (embedding.md §2, §5 to §8) in the DOM: its root inside
 * the host's element, shell `"none"` by default with the scope picker kept,
 * the host's headers on every call (the live stream's too), `onNavigate`,
 * and teardown under the {@link HandleLedger}, with its negative control.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import type { mountSecurityUi as DeclaredSecurity } from "../../../lib/security/mount";
import { afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { expectAbsent, expectNone } from "../../harness/assert";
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
const { mountSecurityApp } = await import("../../../app/security/mountApp");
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
    expectNone(within(root).queryAllByTestId("nav"), "side navs");
    act(() => ui.unmount());
    expectNone(element.children, "the host's children");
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
    expectAbsent(root.querySelector("main"), "a <main> in the mount");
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
