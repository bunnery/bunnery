/**
 * `<JobsConsole>` (`@bunnery/ui/jobs/embed`, bunnery/bunnery#1225) in the
 * DOM, rendered by the host's own React (here the repo's, through Testing
 * Library, as a host app's would be): its root `<div data-bun-ui="jobs">`
 * where the host places it, inside the host's tree and providers; shell
 * `"none"` by default and the sections the host asks for; the theme prop
 * on the root, read on every render, and the layout, never on `<html>`; the
 * host's headers; the page's history by default, and with `onNavigate` and
 * `location` the host's router owning it; the option checks; and teardown
 * under the {@link HandleLedger}, live on, across its sections, with its
 * negative control. It is the mount's core (`jobsAppRender`), which
 * `mount.test.tsx` and `mountLeaks.test.tsx` cover for the mount.
 */
import type {
  JobsConsole as DeclaredConsole,
  JobsConsoleProps,
} from "../../../lib/jobs/embed";
import type { MetaDto } from "../../../app/jobs/api/types";
import type { MockHandler, MockReply } from "./mockFetch";
import {
  focusManager,
  hashKey,
  onlineManager,
  QueryClient,
} from "@tanstack/react-query";
import { afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { createContext, StrictMode, use, useState } from "react";
import { sharedClockState } from "../../../app/jobs/hooks/useNow";
import { act, cleanup, LOADED, render, setupDom, within } from "./dom";
import { HandleLedger, nativeSleep } from "./handleLedger";
import { hello } from "./live/fakes";
import { mockFetch } from "./mockFetch";
import { metaFixture } from "./fixtures";
import { defaultHandlers } from "./renderApp";

setupDom();

/** Loaded after the DOM exists: react-dom decides at evaluation whether one does. */
const { JobsConsoleWith } = await import("../../../app/jobs/JobsConsole");
const embed = await import("../../../app/jobs/embed");
const { showsLocation } = await import("../../../app/kit/mount");

// The entry's component is what the published types declare.
const typed: typeof DeclaredConsole = embed.JobsConsole;
void typed;

beforeAll(() => {
  // React adds one `selectionchange` listener per document, with its first
  // root, and never removes it: make it before any ledger records.
  render(<div />);
  cleanup();
});

/** Undoes what a test set up. */
const undo: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const step of undo.splice(0).reverse()) step();
  window.history.replaceState(null, "", "/jobs");
});

/** Serves the API through the global `fetch` the console sends with, optionally through `wrap`. */
function serveApi(
  handlers: Record<string, MockHandler | MockReply> = {},
  wrap: (
    fetch: (input: string, init: RequestInit) => Promise<Response>,
  ) => (input: string, init: RequestInit) => Promise<Response> = (inner) =>
    inner,
) {
  const mock = mockFetch({ ...defaultHandlers(), ...handlers });
  const served = wrap((input, init) => mock.fetch(input, init));
  const spy = spyOn(globalThis, "fetch").mockImplementation(
    served as unknown as typeof fetch,
  );
  undo.push(() => spy.mockRestore());
  return mock;
}

/** A context of the host's own, to show the console renders inside the host's providers. */
const HostContext = createContext("none");

/** Reads the host's context from inside the console's tree: rendered by `onNavigate`'s host below. */
function HostValue() {
  return <span data-testid="host-value">{use(HostContext)}</span>;
}

/** The host's page: its own provider, a header, and the console in its content area. */
function HostPage(
  props: Partial<JobsConsoleProps> & {
    /** Open the live socket. */
    live?: boolean;
    /** Hand the console the host's `queryClient` unfiltered: the negative control. */
    unfiltered?: boolean;
  },
) {
  const { live = false, unfiltered = false, ...rest } = props;
  return (
    <HostContext value="the host's">
      <header data-testid="host-header">Back office</header>
      <section data-testid="host-main">
        <HostValue />
        <JobsConsoleWith
          apiBase="/jobs-api"
          basePath="/jobs"
          {...rest}
          internals={{
            live: live ? { random: () => 0 } : { disabled: true },
            retry: false,
            unfilteredHost: unfiltered,
          }}
        />
      </section>
    </HostContext>
  );
}

/** The console's root inside the host's content area. */
function rootIn(container: HTMLElement): HTMLElement {
  const main = within(container).getByTestId("host-main");
  const roots = main.querySelectorAll<HTMLElement>(
    ':scope > [data-bun-ui="jobs"]',
  );
  expect(roots).toHaveLength(1);
  return roots[0];
}

describe("<JobsConsole> in the host's tree", () => {
  it('renders its root where the host places it, shell "none" by default', async () => {
    serveApi();
    const { container } = render(<HostPage />);
    const root = rootIn(container);
    expect(root.tagName).toBe("DIV");
    await within(root).findByTestId("overview", {}, LOADED);
    expect(within(root).getByTestId("app-ready").dataset.shell).toBe("none");
    expect(within(root).queryAllByRole("navigation"), "navs").toHaveLength(0);
    expect(within(container).getByTestId("host-value").textContent).toBe(
      "the host's",
    );
    expect(within(container).getByTestId("host-header")).toBeTruthy();
  });

  it("draws the sections the host asks for, under a tabs shell", async () => {
    serveApi();
    const { container } = render(
      <HostPage
        shell="tabs"
        sections={{ docs: false, summoning: false }}
      />,
    );
    const tabs = await within(rootIn(container)).findByTestId(
      "section-tabs",
      {},
      LOADED,
    );
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Overview", "Queues", "Workers", "Runners", "Events"]);
  });

  it("renders under the host's StrictMode and unmounts with nothing left", async () => {
    serveApi();
    const { container, unmount } = render(
      <StrictMode>
        <HostPage />
      </StrictMode>,
    );
    const root = rootIn(container);
    await within(root).findByTestId("overview", {}, LOADED);
    expect(root.querySelectorAll('[data-testid="app-ready"]')).toHaveLength(1);
    act(() => unmount());
    expect(container.children).toHaveLength(0);
  });

  it("puts the theme on the root on every render, and the layout once, never on <html>", async () => {
    serveApi();
    const html = document.documentElement;
    const before = html.getAttributeNames().sort();
    const { container, rerender } = render(
      <HostPage
        theme="dark"
        layout={{ align: "center", maxWidth: 1200 }}
      />,
    );
    const root = rootIn(container);
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.align).toBe("center");
    expect(root.style.getPropertyValue("--content-max-width")).toBe("1200px");
    rerender(
      <HostPage
        theme="light"
        layout={{ align: "center", maxWidth: 1200 }}
      />,
    );
    expect(root.dataset.theme).toBe("light");
    expect(html.getAttributeNames().sort()).toEqual(before);
  });

  it("sends the host's headers and credentials on every call", async () => {
    const mock = serveApi();
    const { container } = render(
      <HostPage
        headers={() => ({ authorization: "Bearer s" })}
        credentials="include"
      />,
    );
    await within(rootIn(container)).findByTestId("overview", {}, LOADED);
    expect(mock.calls.length).toBeGreaterThan(0);
    for (const call of mock.calls) {
      expect(call.headers.authorization).toBe("Bearer s");
      expect(call.credentials).toBe("include");
    }
  });

  it("draws the brand in its own frame, as the mount does", async () => {
    serveApi();
    const brand = { name: "Acme", logo: "/brand/logo.svg" };
    const { container } = render(
      <HostPage
        shell="full"
        brand={brand}
      />,
    );
    const mark = await within(rootIn(container)).findByTestId(
      "brand",
      {},
      LOADED,
    );
    expect(mark.textContent).toBe("Acme");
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
        <JobsConsoleWith
          apiBase="/jobs-api"
          basePath="/jobs"
          theme={{ light: { accent: "teal" } }}
        />,
      ),
    ).toThrow(/^JobsConsole: theme\.light\.accent /);
  });

  it("refuses a bad brand with a TypeError naming the component", () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    undo.push(() => quiet.mockRestore());
    expect(() =>
      render(
        <JobsConsoleWith
          apiBase="/jobs-api"
          basePath="/jobs"
          brand={{ name: "Acme", logo: "https://cdn.example/a.svg" }}
        />,
      ),
    ).toThrow(
      new TypeError(
        "JobsConsole: brand.logo must be a path on this origin or a data:image/svg+xml URL (the pages' CSP allows images from nowhere else)",
      ),
    );
  });

  it("shows a section the host switched off as not available, as the mount does", async () => {
    serveApi();
    const { container } = render(
      <HostPage
        sections={{ queues: false }}
        location="/jobs/queues"
        onNavigate={() => {}}
      />,
    );
    const root = rootIn(container);
    await within(root).findByText("Not available here", {}, LOADED);
    expect(within(root).queryAllByTestId("queues-list")).toHaveLength(0);
  });

  it("refuses a missing apiBase or basePath with a TypeError naming it", () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    undo.push(() => quiet.mockRestore());
    expect(() =>
      render(
        <JobsConsoleWith
          apiBase=""
          basePath="/jobs"
        />,
      ),
    ).toThrow(new TypeError("JobsConsole needs apiBase, a non-empty string"));
    expect(() =>
      render(
        <JobsConsoleWith
          apiBase="/jobs-api"
          basePath={undefined as never}
        />,
      ),
    ).toThrow(new TypeError("JobsConsole needs basePath, a non-empty string"));
    expect(() =>
      render(
        <JobsConsoleWith
          apiBase="/jobs-api"
          basePath="/jobs"
          fetch={"no" as never}
        />,
      ),
    ).toThrow(TypeError);
    expect(() =>
      render(
        <JobsConsoleWith
          apiBase="/jobs-api"
          basePath="/jobs"
          queryClient={{} as never}
        />,
      ),
    ).toThrow(
      new TypeError(
        "JobsConsole: queryClient must be a TanStack Query QueryClient",
      ),
    );
    // The options every UI shares, checked as the mount checks them.
    expect(() =>
      render(
        <JobsConsoleWith
          apiBase="/jobs-api"
          basePath="/jobs"
          csrfHeader={"bad header" as never}
        />,
      ),
    ).toThrow(
      new TypeError("JobsConsole: csrfHeader must be a header name or false"),
    );
    expect(() =>
      render(
        <JobsConsoleWith
          apiBase="/jobs-api"
          basePath="/jobs"
          unauthorized={{ redirectTo: "login" }}
        />,
      ),
    ).toThrow(
      new TypeError(
        'JobsConsole: unauthorized.redirectTo must be a path starting with "/" or an absolute http: or https: URL',
      ),
    );
  });
});

describe("<JobsConsole> on the host's queryClient", () => {
  /** The host's own answer under `GET /meta`'s key, a valid one so a console reading it still renders. */
  const HOSTS_ANSWER = metaFixture();

  /** The host's client, holding the host's own answer under a key the console uses too (`GET /meta`'s). */
  function hostClient(): QueryClient {
    const host = new QueryClient();
    host.setQueryData(["meta", "info"], HOSTS_ANSWER);
    return host;
  }

  /** How many observers the host's own `GET /meta` entry (the key's plain hash) has. */
  function hostsEntryObservers(host: QueryClient): number {
    return (
      host
        .getQueryCache()
        .get(hashKey(["meta", "info"]))
        ?.getObserversCount() ?? -1
    );
  }

  /** The console's queries in the host's cache. */
  function consoles(host: QueryClient) {
    return host
      .getQueryCache()
      .getAll()
      .filter((query) => query.queryHash.startsWith("@bunnery/ui:jobs:"));
  }

  it("reads into the host's cache, beside the host's own, and unmounting leaves the host's alone", async () => {
    serveApi();
    const host = hostClient();
    const { container, unmount } = render(<HostPage queryClient={host} />);
    await within(rootIn(container)).findByTestId("overview", {}, LOADED);
    // Its queries are in the host's cache, `/meta`'s under the same key as
    // the host's but in an entry of its own.
    expect(consoles(host).length).toBeGreaterThan(0);
    expect(
      consoles(host).some(
        (query) => hashKey(query.queryKey) === hashKey(["meta", "info"]),
      ),
    ).toBe(true);
    expect(host.getQueryData<MetaDto>(["meta", "info"])).toBe(HOSTS_ANSWER);
    // Its `GET /meta` reads its own entry, never the host's.
    expect(hostsEntryObservers(host)).toBe(0);
    await act(async () => {
      unmount();
      await nativeSleep(20);
    });
    expect(consoles(host)).toHaveLength(0);
    expect(host.getQueryData<MetaDto>(["meta", "info"])).toBe(HOSTS_ANSWER);
    expect(host.getQueryCache().getAll()).toHaveLength(1);
  });

  it("negative control: given the host's client unfiltered, it reads the host's own entry", async () => {
    serveApi();
    const host = hostClient();
    const { container } = render(
      <HostPage
        queryClient={host}
        unfiltered
      />,
    );
    await within(rootIn(container)).findByTestId("overview", {}, LOADED);
    // The host's own entry, the one the host wrote, is the console's too.
    expect(hostsEntryObservers(host)).toBeGreaterThan(0);
  });

  it("negative control: given the host's client unfiltered, unmounting empties the host's cache", async () => {
    serveApi();
    const host = new QueryClient();
    host.setQueryData(["host", "orders"], "the host's");
    const { container, unmount } = render(
      <HostPage
        queryClient={host}
        unfiltered
      />,
    );
    await within(rootIn(container)).findByTestId("overview", {}, LOADED);
    expect(host.getQueryData<string>(["host", "orders"])).toBe("the host's");
    await act(async () => {
      unmount();
      await nativeSleep(20);
    });
    expect(host.getQueryCache().getAll()).toHaveLength(0);
  });
});

describe("<JobsConsole>'s history", () => {
  it("by default pushes the page's history", async () => {
    serveApi();
    const { container } = render(<HostPage shell="tabs" />);
    const root = rootIn(container);
    const tabs = await within(root).findByTestId("section-tabs", {}, LOADED);
    act(() => within(tabs).getByRole("link", { name: "Queues" }).click());
    expect(window.location.pathname).toBe("/jobs/queues");
    await within(root).findByTestId("queues-list", {}, LOADED);
  });

  it("with onNavigate and location, the host's router owns history", async () => {
    serveApi();
    const calls: [string, boolean][] = [];
    /** A host router: its own location, moved by onNavigate or by the host. */
    let go: (path: string) => void = () => {};
    function Routed() {
      const [location, setLocation] = useState("/jobs");
      go = setLocation;
      return (
        <HostPage
          shell="tabs"
          location={location}
          onNavigate={(path, { replace }) => {
            calls.push([path, replace]);
            setLocation(path);
          }}
        />
      );
    }
    const { container } = render(<Routed />);
    const root = rootIn(container);
    const tabs = await within(root).findByTestId("section-tabs", {}, LOADED);
    act(() => within(tabs).getByRole("link", { name: "Queues" }).click());
    expect(calls).toEqual([["/jobs/queues", false]]);
    // The page's own URL is the host's to move.
    expect(window.location.pathname).toBe("/jobs");
    await within(root).findByTestId("queues-list", {}, LOADED);
    // The host's own navigation (its menu, back): the console follows.
    act(() => go("/jobs/workers"));
    await within(root).findByTestId("workers-list", {}, LOADED);
    act(() => go("/jobs"));
    await within(root).findByTestId("overview", {}, LOADED);
    expect(calls).toHaveLength(1);
  });

  it("starts at location, and a location without a query keeps the console's", async () => {
    serveApi();
    let go: (path: string) => void = () => {};
    const seen: string[] = [];
    function Routed() {
      const [location, setLocation] = useState("/jobs/queues");
      go = setLocation;
      return (
        <HostPage
          location={location}
          onNavigate={(path) => {
            seen.push(path);
            // A router that reports the path alone, as `location.pathname`.
            setLocation(new URL(path, "http://x").pathname);
          }}
        />
      );
    }
    window.history.replaceState(null, "", "/elsewhere");
    const { container } = render(<Routed />);
    const root = rootIn(container);
    await within(root).findByTestId("queues-list", {}, LOADED);
    // The page's address was not the console's starting point.
    expect(seen).toEqual([]);
    act(() => go("/jobs/queues"));
    await within(root).findByTestId("queues-list", {}, LOADED);
    // Negative control: a different path is shown.
    act(() => go("/jobs/runners"));
    await within(root).findByTestId("runners-list", {}, LOADED);
  });

  it("compares a location without a query by its path alone", () => {
    const at = { pathname: "/jobs/queues", search: "?state=failed" };
    expect(showsLocation(at, "/jobs/queues")).toBe(true);
    expect(showsLocation(at, "/jobs/queues?state=failed")).toBe(true);
    // Negative controls: another query, another path.
    expect(showsLocation(at, "/jobs/queues?state=active")).toBe(false);
    expect(showsLocation(at, "/jobs/workers")).toBe(false);
  });

  it("renders nothing in its root for a location outside its basePath", async () => {
    serveApi();
    const { container } = render(
      <HostPage
        location="/billing"
        onNavigate={() => {}}
      />,
    );
    const root = rootIn(container);
    await act(async () => {
      await nativeSleep(50);
    });
    expect(within(root).queryByTestId("app-ready")).toBeNull();
  });
});

describe("<JobsConsole> leaves nothing behind", () => {
  /** Lets fetches answer and React commit, on timers the ledger never records. */
  async function flush(rounds = 3): Promise<void> {
    for (let index = 0; index < rounds; index++) {
      await act(async () => {
        await nativeSleep(10);
      });
    }
  }

  it("live on, across its sections: every handle closes when the host unmounts it", async () => {
    expect(focusManager.hasListeners()).toBe(false);
    expect(onlineManager.hasListeners()).toBe(false);
    expect(sharedClockState()).toEqual({ subscribers: 0, running: false });
    const ledger = new HandleLedger();
    ledger.install();
    undo.push(() => {
      ledger.disposeAll();
      ledger.uninstall();
    });
    serveApi({}, (inner) => ledger.trackFetch(inner));
    let go: (path: string) => void = () => {};
    function Routed() {
      const [location, setLocation] = useState("/jobs");
      go = setLocation;
      return (
        <HostPage
          live
          shell="full"
          location={location}
          onNavigate={(path) => setLocation(path)}
        />
      );
    }
    const { container, unmount } = render(<Routed />);
    const root = rootIn(container);
    await within(root).findByTestId("overview", {}, LOADED);
    // It started: its socket, said hello to.
    for (let tries = 0; ledger.sockets.length === 0 && tries < 200; tries++) {
      await flush(1);
    }
    expect(ledger.sockets.length).toBeGreaterThan(0);
    const socket = ledger.sockets.at(-1)!;
    await act(async () => {
      socket.open();
      socket.receive(hello());
    });
    await flush();
    for (const path of [
      "/jobs/queues",
      "/jobs/workers",
      "/jobs/events",
      "/jobs",
    ]) {
      await act(async () => {
        go(path);
        await nativeSleep(20);
      });
    }
    expect(ledger.opened("fetch").length).toBeGreaterThan(0);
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
    expect(focusManager.hasListeners()).toBe(false);
    expect(sharedClockState()).toEqual({ subscribers: 0, running: false });
  });
});
