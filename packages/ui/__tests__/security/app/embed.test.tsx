/**
 * `<SecurityConsole>` (`@bunnery/ui/security/embed`,
 * bunnery/bunnery#1225) in the DOM, rendered by the host's own React (here
 * the repo's, through Testing Library, as a host app's would be): its root
 * `<div data-bun-ui="security">` where the host places it, inside the
 * host's tree and providers, shell `"none"` by default with the scope
 * picker kept; the host's headers; with `onNavigate` and `location` the
 * host's router owning history; the idle timeout inside the root, which
 * locked replaces the console alone; the option checks; and teardown under
 * the {@link HandleLedger}, live on, across its sections, with its negative
 * control. It is the mount's core (`securityAppRender`), which
 * `mount.test.tsx` covers for the mount.
 */
import type {
  SecurityConsole as DeclaredConsole,
  SecurityConsoleProps,
} from "../../../lib/security/embed";
import type { MockHandler, MockReply } from "./mockApi";
import { afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { createContext, StrictMode, use, useState } from "react";
import { HandleLedger, nativeSleep } from "../../harness/handleLedger";
import { act, cleanup, LOADED, render, setupDom, waitFor, within } from "./dom";
import { defaultRoutes, mockApi, problem } from "./mockApi";

setupDom();

/** Loaded after the DOM exists: react-dom decides at evaluation whether one does. */
const { SecurityConsoleWith } =
  await import("../../../app/security/SecurityConsole");
const embed = await import("../../../app/security/embed");

// The entry's component is what the published types declare.
const typed: typeof DeclaredConsole = embed.SecurityConsole;
void typed;

beforeAll(() => {
  render(<div />);
  cleanup();
});

/** Undoes what a test set up. */
const undo: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const step of undo.splice(0).reverse()) step();
  window.history.replaceState(null, "", "/security");
});

/** A `fetch` as the clients call it. */
type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** Serves the fake API through the global `fetch` the console sends with, optionally through `wrap`. */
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

/** A context of the host's own, to show the console renders inside the host's providers. */
const HostContext = createContext("none");

/** Reads the host's context. */
function HostValue() {
  return <span data-testid="host-value">{use(HostContext)}</span>;
}

/** What the host's page takes: the console's props, and whether its live stream opens. */
interface HostPageProps extends Partial<SecurityConsoleProps> {
  /** Open the live stream (the console's own `live` is its stream's path). */
  stream?: boolean;
  /** Hand the console the host's `queryClient` unfiltered: the negative control. */
  unfiltered?: boolean;
}

/** The host's page: its own provider, its own content, and the console in its content area. */
function HostPage(props: HostPageProps) {
  const { stream = false, unfiltered = false, ...rest } = props;
  return (
    <HostContext value="the host's">
      <p data-testid="host-content">The host's own content</p>
      <section data-testid="host-main">
        <HostValue />
        <SecurityConsoleWith
          apiBase="/security/api"
          basePath="/security"
          {...rest}
          internals={{
            retry: false,
            live: { disabled: !stream },
            storage: null,
            unfilteredHost: unfiltered,
          }}
        />
      </section>
    </HostContext>
  );
}

/** The console's root inside the host's content area. */
function rootIn(container: HTMLElement): HTMLElement {
  const roots = within(container)
    .getByTestId("host-main")
    .querySelectorAll<HTMLElement>(':scope > [data-bun-ui="security"]');
  expect(roots).toHaveLength(1);
  return roots[0];
}

/** A host router: its own location, moved by `onNavigate` or by the host (`go`). */
function routed(start: string, more: HostPageProps = {}) {
  const calls: string[] = [];
  let go: (path: string) => void = () => {};
  function Routed() {
    const [location, setLocation] = useState(start);
    go = setLocation;
    return (
      <HostPage
        {...more}
        location={location}
        onNavigate={(path) => {
          calls.push(path);
          setLocation(path);
        }}
      />
    );
  }
  return { calls, go: (path: string) => go(path), Routed };
}

describe("<SecurityConsole> in the host's tree", () => {
  it('renders its root where the host places it, shell "none" keeping the scope picker', async () => {
    serveApi();
    const { container } = render(
      <StrictMode>
        <HostPage />
      </StrictMode>,
    );
    const root = rootIn(container);
    await within(root).findByTestId("analytics", {}, LOADED);
    expect(within(root).getByTestId("app-bar")).toBeTruthy();
    expect(within(root).getByTestId("scope-picker")).toBeTruthy();
    expect(within(root).queryAllByTestId("nav"), "side navs").toHaveLength(0);
    expect(within(container).getByTestId("host-value").textContent).toBe(
      "the host's",
    );
  });

  it("sends the host's headers on every call", async () => {
    const api = serveApi();
    const { container } = render(
      <HostPage headers={() => ({ authorization: "Bearer s" })} />,
    );
    await within(rootIn(container)).findByTestId("analytics", {}, LOADED);
    expect(api.calls.length).toBeGreaterThan(0);
    for (const call of api.calls)
      expect(call.headers.get("authorization")).toBe("Bearer s");
  });

  it("puts the theme on the root on every render, never on <html>", () => {
    serveApi();
    const { container, rerender } = render(<HostPage theme="dark" />);
    const root = rootIn(container);
    expect(root.dataset.theme).toBe("dark");
    rerender(<HostPage theme="light" />);
    expect(root.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("sets the theme object's colours on its own root, by value, and drops them on unmount", () => {
    serveApi();
    const theme = {
      mode: "light",
      light: { accent: "#0f766e" },
      dark: { accent: "#2dd4bf" },
    } as const;
    const { container, rerender, unmount } = render(<HostPage theme={theme} />);
    const root = rootIn(container);
    expect(root.style.getPropertyValue("--accent")).toBe("#0f766e");
    expect(
      document.documentElement.style.getPropertyValue("--accent"),
      "<html>'s accent",
    ).toBe("");
    // A new object with the same colours changes nothing; a new scheme does.
    rerender(<HostPage theme={{ ...theme }} />);
    expect(root.style.getPropertyValue("--accent")).toBe("#0f766e");
    rerender(<HostPage theme={{ ...theme, mode: "dark" }} />);
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.getPropertyValue("--accent")).toBe("#2dd4bf");
    rerender(<HostPage theme="light" />);
    expect(
      root.style.getPropertyValue("--accent"),
      "the string drops them",
    ).toBe("");
    rerender(<HostPage theme={theme} />);
    expect(root.style.getPropertyValue("--accent")).toBe("#0f766e");
    unmount();
    expect(root.style.getPropertyValue("--accent"), "after unmount").toBe("");
  });

  it("refuses a bad theme object with a TypeError naming the component", () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    undo.push(() => quiet.mockRestore());
    expect(() =>
      render(
        <SecurityConsoleWith
          apiBase="/security/api"
          basePath="/security"
          theme={{ light: { accent: "teal" } }}
        />,
      ),
    ).toThrow(/^SecurityConsole: theme\.light\.accent /);
  });

  it("refuses a bad idleText, apiBase or basePath with a TypeError naming it", () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    undo.push(() => quiet.mockRestore());
    expect(() =>
      render(
        <SecurityConsoleWith
          apiBase="/security/api"
          basePath="/security"
          idleText={{ lockTitle: " " }}
        />,
      ),
    ).toThrow(
      new TypeError(
        "SecurityConsole: idleText.lockTitle must be a non-empty string",
      ),
    );
    expect(() =>
      render(
        <SecurityConsoleWith
          apiBase=""
          basePath="/security"
        />,
      ),
    ).toThrow(
      new TypeError("SecurityConsole needs apiBase, a non-empty string"),
    );
    expect(() =>
      render(
        <SecurityConsoleWith
          apiBase="/security/api"
          basePath={undefined as never}
        />,
      ),
    ).toThrow(
      new TypeError("SecurityConsole needs basePath, a non-empty string"),
    );
    expect(() =>
      render(
        <SecurityConsoleWith
          apiBase="/security/api"
          basePath="/security"
          queryClient={"client" as never}
        />,
      ),
    ).toThrow(
      new TypeError(
        "SecurityConsole: queryClient must be a TanStack Query QueryClient",
      ),
    );
    // The options every UI shares, checked as the mount checks them.
    expect(() =>
      render(
        <SecurityConsoleWith
          apiBase="/security/api"
          basePath="/security"
          sections={{ policies: "no" as never }}
        />,
      ),
    ).toThrow(
      new TypeError("SecurityConsole: sections.policies must be a boolean"),
    );
    expect(() =>
      render(
        <SecurityConsoleWith
          apiBase="/security/api"
          basePath="/security"
          csrfHeader={"bad header" as never}
        />,
      ),
    ).toThrow(
      new TypeError("SecurityConsole: csrfHeader must be a header name"),
    );
    expect(() =>
      render(
        <SecurityConsoleWith
          apiBase="/security/api"
          basePath="/security"
          unauthorized={{ redirectTo: "login" }}
        />,
      ),
    ).toThrow(
      new TypeError(
        'SecurityConsole: unauthorized.redirectTo must be a path starting with "/" or an absolute http: or https: URL',
      ),
    );
  });
});

describe("<SecurityConsole> on the host's queryClient", () => {
  /** The host's own query and mutation, which the console must leave as they are. */
  function hostClient() {
    const host = new QueryClient();
    host.setQueryData(["host", "orders"], "the host's");
    const mutation = host
      .getMutationCache()
      .build(host, { mutationFn: () => Promise.resolve("saved") });
    return { host, mutation };
  }

  /** The console's queries in the host's cache. */
  function consoles(host: QueryClient) {
    return host
      .getQueryCache()
      .getAll()
      .filter((query) => query.queryHash.startsWith("@bunnery/ui:security:"));
  }

  /**
   * Renders the console on `host` with the idle timeout on, and moves it
   * across its sections: each move reports activity, which this fake API
   * answers with a 404 (no session here), a change of identity, on which
   * the console drops what the previous person read.
   */
  async function signedInAgain(host: QueryClient, unfiltered = false) {
    serveApi((inner) => inner, { "GET /session": idleSession("active") });
    const page = routed("/security", { queryClient: host, unfiltered });
    const rendered = render(<page.Routed />);
    await within(rootIn(rendered.container)).findByTestId(
      "app-bar",
      {},
      LOADED,
    );
    for (const path of ["/security/bans", "/security/events", "/security"]) {
      await act(async () => {
        page.go(path);
        await nativeSleep(20);
      });
    }
    return rendered;
  }

  it("resets only its own queries when another person signs in, and unmounting leaves the host's client as it was", async () => {
    const { host, mutation } = hostClient();
    const { unmount } = await signedInAgain(host);
    expect(consoles(host).length).toBeGreaterThan(0);
    expect(host.getQueryData<string>(["host", "orders"])).toBe("the host's");
    expect(host.getMutationCache().getAll() as object[]).toContain(mutation);
    await act(async () => {
      unmount();
      await nativeSleep(20);
    });
    expect(consoles(host)).toHaveLength(0);
    expect(host.getQueryData<string>(["host", "orders"])).toBe("the host's");
    expect(host.getMutationCache().getAll() as object[]).toEqual([mutation]);
    // Still the host's working client: it reads as before.
    await expect(
      host.fetchQuery({
        queryKey: ["host", "fresh"],
        queryFn: () => Promise.resolve("read"),
      }),
    ).resolves.toBe("read");
  });

  it("negative control: given the host's client unfiltered, the same moves reset the host's query and drop its mutation", async () => {
    const { host, mutation } = hostClient();
    const { unmount } = await signedInAgain(host, true);
    expect(host.getQueryData<string>(["host", "orders"])).toBeUndefined();
    expect(host.getMutationCache().getAll() as object[]).not.toContain(
      mutation,
    );
    await act(async () => {
      unmount();
      await nativeSleep(20);
    });
    expect(host.getQueryCache().getAll()).toHaveLength(0);
  });
});

describe("<SecurityConsole>'s history", () => {
  it("with onNavigate and location, the host's router owns history", async () => {
    serveApi();
    const host = routed("/security", { shell: "tabs" });
    const { container } = render(<host.Routed />);
    const root = rootIn(container);
    const tabs = await within(root).findByTestId("section-tabs", {}, LOADED);
    act(() => within(tabs).getByRole("link", { name: "Bans" }).click());
    expect(host.calls).toEqual(["/security/bans"]);
    expect(window.location.pathname).toBe("/security");
    await within(root).findByTestId("bans", {}, LOADED);
    // The host's own navigation: the console follows.
    act(() => host.go("/security"));
    await within(root).findByTestId("analytics", {}, LOADED);
    expect(host.calls).toHaveLength(1);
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

describe("<SecurityConsole>'s idle timeout", () => {
  it("sits inside the root; locked, it replaces the console alone, the host's page and address bar left as they are", async () => {
    let locked = false;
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
    window.history.replaceState(null, "", "/security/bans?q=203.0.113.7");
    const { container } = render(<HostPage />);
    const root = rootIn(container);
    await within(root).findByTestId("app-bar", {}, LOADED);
    expect(root.querySelector(".idle-guard")).not.toBeNull();
    locked = true;
    // Any refused call locks: the next screen's.
    act(() => {
      window.history.pushState(null, "", "/security/audit?q=other");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    const lock = await within(root).findByTestId("idle-lock", {}, LOADED);
    expect(lock.tagName).toBe("SECTION");
    expect(within(container).getByTestId("host-content").isConnected).toBe(
      true,
    );
    expect(window.location.search).toBe("?q=other");
    expect(window.location.pathname).toBe("/security/audit");
  });
});

describe("<SecurityConsole> leaves nothing behind", () => {
  it("live on, across its sections: every handle closes when the host unmounts it", async () => {
    const ledger = new HandleLedger();
    ledger.install();
    undo.push(() => {
      ledger.disposeAll();
      ledger.uninstall();
    });
    serveApi((inner) => ledger.trackFetch(inner), {
      "GET /session": idleSession("active"),
      "GET /live": () =>
        new Response('event: subscribed\ndata: {"at":"e1:0"}\n\n', {
          headers: { "content-type": "text/event-stream" },
        }),
    });
    const host = routed("/security", { shell: "full", stream: true });
    const { container, unmount } = render(<host.Routed />);
    const root = rootIn(container);
    await within(root).findByTestId("analytics", {}, LOADED);
    await waitFor(() =>
      expect(
        ledger.opened("fetch", (handle) => handle.detail.includes("/live"))
          .length,
      ).toBeGreaterThan(0),
    );
    for (const path of [
      "/security/bans",
      "/security/events",
      "/security/audit",
      "/security",
    ]) {
      await act(async () => {
        host.go(path);
        await nativeSleep(20);
      });
    }
    // The tracker listens on the document for the setting's kinds.
    expect(
      ledger.opened("listener", (handle) =>
        /document (?:pointerdown|keydown|wheel)/.test(handle.detail),
      ).length,
    ).toBeGreaterThan(0);
    // Negative control: still rendered, so something is open.
    expect(() => ledger.assertNoneOpen()).toThrow("outlived the unmount");
    await act(async () => {
      unmount();
      await nativeSleep(20);
    });
    await act(async () => {
      await nativeSleep(20);
    });
    ledger.assertNoneOpen();
  });
});
