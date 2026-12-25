/**
 * `mountJobsUi` (embedding.md §2, §5 to §8) in the DOM: the root it creates
 * inside the host's element, its shell, the reader's `rem`, theme and layout
 * on the root, the host's headers and credentials, `onUnauthorized`, both
 * kinds of history, a path outside `basePath`, and teardown, two mounts and
 * a remount; the host's `fetch` and `encryptor`, through which every API
 * request goes (the kit's `mountFetch` with them, and their checks). What
 * leaks is `mountLeaks.test.tsx`'s.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import type {
  JobsMountOptions,
  mountJobsUi as DeclaredJobs,
} from "../../../lib/jobs/mount";
import type { MockHandler, MockReply } from "./mockFetch";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { jobsSectionLabels } from "../../../lib/jobs/browser/sections";
import { act, LOADED, page, setupDom, waitFor, within } from "./dom";
import { metaFixture } from "./fixtures";
import { FakeSocket } from "./live/fakes";
import { mockFetch } from "./mockFetch";
import { defaultHandlers } from "./renderApp";

setupDom();

/** Loaded after the DOM exists: react-dom decides at evaluation whether one does. */
const { mountConfig, mountJobsApp } =
  await import("../../../app/jobs/mountApp");
const { mountJobsUi } = await import("../../../app/jobs/mount");
const { mountFetch } = await import("../../../app/kit/mount");

/** Everything one test mounted, unmounted after it. */
const mounted: MountedUi[] = [];
/** Restores the global `fetch` after a test that served the API. */
let restoreFetch: (() => void) | undefined;
afterEach(() => {
  for (const ui of mounted.splice(0)) act(() => ui.unmount());
  restoreFetch?.();
  restoreFetch = undefined;
});

/** A host element in the page, with an id of its own. */
function hostElement(id = "host"): HTMLElement {
  const element = document.createElement("section");
  element.id = id;
  element.className = "host-area";
  document.body.append(element);
  return element;
}

/** Serves the API from `handlers` over the default ones, through the global `fetch` the mount sends with. */
function serveApi(handlers: Record<string, MockHandler | MockReply> = {}) {
  const mock = mockFetch({ ...defaultHandlers(), ...handlers });
  const spy = spyOn(globalThis, "fetch").mockImplementation(((
    input: string,
    init: RequestInit,
  ) => mock.fetch(input, init)) as unknown as typeof fetch);
  restoreFetch = () => spy.mockRestore();
  return mock;
}

/** Mounts with the test internals (no socket, no retries). */
function mount(
  element: HTMLElement,
  options: Partial<JobsMountOptions> = {},
): MountedUi {
  let ui: MountedUi | undefined;
  act(() => {
    ui = mountJobsApp(
      element,
      { apiBase: "/jobs-api", basePath: "/jobs", ...options },
      { live: { disabled: true }, retry: false },
    );
  });
  mounted.push(ui!);
  return ui!;
}

/** The root a mount made inside `element`. */
function rootOf(element: HTMLElement): HTMLElement {
  const roots = element.querySelectorAll<HTMLElement>(
    ':scope > [data-bun-ui="jobs"]',
  );
  expect(roots).toHaveLength(1);
  return roots[0];
}

describe("the mount root", () => {
  it("is a div it creates inside the host's element, which it leaves as it was", async () => {
    serveApi();
    const element = hostElement();
    mount(element);
    const root = rootOf(element);
    expect(root.tagName).toBe("DIV");
    await within(root).findByTestId("overview", {}, LOADED);
    expect(element.getAttributeNames().sort()).toEqual(["class", "id"]);
    expect(element.className).toBe("host-area");
    expect(element.style.length).toBe(0);
  });

  it('draws shell "none" by default: no header, no nav', async () => {
    serveApi();
    const element = hostElement();
    mount(element);
    const root = rootOf(element);
    await within(root).findByTestId("overview", {}, LOADED);
    expect(within(root).getByTestId("app-ready").dataset.shell).toBe("none");
    expect(within(root).queryAllByRole("banner"), "headers").toHaveLength(0);
    expect(within(root).queryAllByRole("navigation"), "navs").toHaveLength(0);
  });

  it('draws the shell the host asks for ("tabs")', async () => {
    serveApi();
    const element = hostElement();
    mount(element, { shell: "tabs" });
    const tabs = await within(rootOf(element)).findByTestId(
      "section-tabs",
      {},
      LOADED,
    );
    expect(within(tabs).getAllByRole("link")[0].textContent).toBe("Overview");
  });

  it("leaves out the sections the host switches off; an undefined one is on (#975)", async () => {
    serveApi();
    const element = hostElement();
    mount(element, {
      shell: "tabs",
      sections: { manage: undefined, docs: false, summoning: false },
    });
    const tabs = await within(rootOf(element)).findByTestId(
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

  it("reads each section unset or undefined as on (the live socket reads manage too)", () => {
    const sectionsOf = (sections?: JobsMountOptions["sections"]) =>
      mountConfig({ apiBase: "/api", basePath: "/jobs", sections }, "none")
        .sections;
    const all = {
      manage: true,
      docs: true,
      summoning: true,
      overview: true,
      queues: true,
      workers: true,
      providers: true,
      runners: true,
      events: true,
    };
    expect(sectionsOf()).toEqual(all);
    expect(sectionsOf({ manage: undefined, summoning: undefined })).toEqual(
      all,
    );
    expect(sectionsOf({ summoning: false })).toEqual({
      ...all,
      summoning: false,
    });
  });

  it("refuses a missing element, apiBase or basePath with a TypeError", () => {
    expect(() =>
      mountJobsUi(null as unknown as HTMLElement, {
        apiBase: "/jobs-api",
        basePath: "/jobs",
      }),
    ).toThrow(TypeError);
    expect(() =>
      mountJobsUi(hostElement(), { basePath: "/jobs" } as JobsMountOptions),
    ).toThrow("mountJobsUi needs apiBase");
    expect(() =>
      mountJobsUi(hostElement(), { apiBase: "/jobs-api" } as JobsMountOptions),
    ).toThrow("mountJobsUi needs basePath");
    expect(
      document.querySelectorAll("[data-bun-ui]"),
      "mount roots",
    ).toHaveLength(0);
  });
});

describe("the reader's rem, the theme and the layout", () => {
  it("sets --bun-ui-rem from a probe at font-size: medium (a larger default honoured)", async () => {
    serveApi();
    const real = window.getComputedStyle.bind(window);
    const spy = spyOn(window, "getComputedStyle").mockImplementation(
      (element: Element) =>
        (element as HTMLElement).style?.fontSize === "medium"
          ? ({ fontSize: "20px" } as CSSStyleDeclaration)
          : real(element),
    );
    try {
      const element = hostElement();
      mount(element);
      const root = rootOf(element);
      expect(root.style.getPropertyValue("--bun-ui-rem")).toBe("20px");
      // The probe is gone.
      expect(root.querySelectorAll("span[style]"), "probes").toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("negative control: no pixel size reported, no property (the stylesheet's 16px then)", () => {
    serveApi();
    const spy = spyOn(window, "getComputedStyle").mockImplementation(
      () =>
        ({
          fontSize: "medium",
        }) as CSSStyleDeclaration,
    );
    try {
      const element = hostElement();
      mount(element);
      expect(rootOf(element).style.getPropertyValue("--bun-ui-rem")).toBe("");
    } finally {
      spy.mockRestore();
    }
  });

  it("puts the theme and layout on the root, never on <html>", () => {
    serveApi();
    const element = hostElement();
    const ui = mount(element, {
      theme: "dark",
      layout: { align: "center", maxWidth: 960 },
    });
    const root = rootOf(element);
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.align).toBe("center");
    expect(root.dataset.layoutScope).toBe("content");
    expect(root.style.getPropertyValue("--content-max-width")).toBe("960px");
    expect(
      document.documentElement.dataset.theme,
      "<html>'s theme",
    ).toBeUndefined();
    expect(
      document.documentElement.dataset.align,
      "<html>'s align",
    ).toBeUndefined();
    act(() => ui.setTheme("light"));
    expect(root.dataset.theme).toBe("light");
    act(() => ui.setTheme("system"));
    expect(root.dataset.theme, "the root's theme under system").toBeUndefined();
  });

  it("defaults to theme \"inherit\" (the host's, via themeSource) and the host's width", () => {
    serveApi();
    let host: "light" | "dark" = "dark";
    const element = hostElement();
    const ui = mount(element, { themeSource: () => host });
    const root = rootOf(element);
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.align).toBe("left");
    expect(root.style.getPropertyValue("--content-max-width")).toBe("none");
    host = "light";
    act(() => ui.setTheme("inherit"));
    expect(root.dataset.theme).toBe("light");
  });
});

describe("the theme's object form", () => {
  /** A media query list whose `matches` a test flips, with its listeners. */
  function fakeDarkQuery(initial: boolean) {
    const listeners = new Set<() => void>();
    const query = {
      matches: initial,
      media: "(prefers-color-scheme: dark)",
      addEventListener: (_type: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        listeners.delete(listener),
    };
    const spy = spyOn(window, "matchMedia").mockImplementation(
      () => query as unknown as MediaQueryList,
    );
    return {
      listeners,
      set: (dark: boolean) => {
        query.matches = dark;
        for (const listener of listeners) listener();
      },
      restore: () => spy.mockRestore(),
    };
  }

  const theme = {
    mode: "light",
    light: { accent: "#0f766e", bg: "#fafafa" },
    dark: { accent: "#2dd4bf" },
  } as const;

  it("sets the scheme's colours on the root alone, and the other scheme's when it changes", () => {
    serveApi();
    const element = hostElement();
    const ui = mount(element, { theme });
    const root = rootOf(element);
    expect(root.dataset.theme).toBe("light");
    expect(root.style.getPropertyValue("--accent")).toBe("#0f766e");
    expect(root.style.getPropertyValue("--bg")).toBe("#fafafa");
    expect(
      document.documentElement.style.getPropertyValue("--accent"),
      "<html>'s accent",
    ).toBe("");
    expect(element.style.getPropertyValue("--accent"), "the host's").toBe("");
    act(() => ui.setTheme({ ...theme, mode: "dark" }));
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.getPropertyValue("--accent")).toBe("#2dd4bf");
    expect(root.style.getPropertyValue("--bg"), "dark sets no bg").toBe("");
    // The string form drops the colours: the stylesheet's tokens again.
    act(() => ui.setTheme("light"));
    expect(root.style.getPropertyValue("--accent")).toBe("");
    expect(
      root.style.getPropertyValue("--bun-ui-rem"),
      "the rem stays",
    ).not.toBe(undefined);
  });

  it("follows the UI's own toggle (data-theme on the root)", async () => {
    serveApi();
    const element = hostElement();
    mount(element, { theme });
    const root = rootOf(element);
    root.dataset.theme = "dark";
    await waitFor(() =>
      expect(root.style.getPropertyValue("--accent")).toBe("#2dd4bf"),
    );
    root.dataset.theme = "light";
    await waitFor(() =>
      expect(root.style.getPropertyValue("--accent")).toBe("#0f766e"),
    );
  });

  it('follows prefers-color-scheme under "system", and stops on unmount', () => {
    serveApi();
    const query = fakeDarkQuery(false);
    try {
      const element = hostElement();
      const ui = mount(element, { theme: { ...theme, mode: "system" } });
      const root = rootOf(element);
      expect(root.dataset.theme).toBeUndefined();
      expect(root.style.getPropertyValue("--accent")).toBe("#0f766e");
      act(() => query.set(true));
      expect(root.style.getPropertyValue("--accent")).toBe("#2dd4bf");
      expect(query.listeners.size).toBe(1);
      act(() => ui.unmount());
      expect(query.listeners.size, "listeners after unmount").toBe(0);
    } finally {
      query.restore();
    }
  });

  it('"inherit" as the object\'s mode reads themeSource, and is the default', () => {
    serveApi();
    const element = hostElement();
    mount(element, {
      theme: { dark: { accent: "#2dd4bf" } },
      themeSource: () => "dark",
    });
    const root = rootOf(element);
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.getPropertyValue("--accent")).toBe("#2dd4bf");
  });

  it("warns in the console about a pair below AA contrast, as the server logs (the check loaded on demand)", async () => {
    serveApi();
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const messages = () => warn.mock.calls.map(([message]) => String(message));
    try {
      const ui = mount(hostElement(), {
        theme: { light: { accent: "#eeeeee" } },
      });
      await waitFor(() =>
        expect(messages()).toContain(
          "mounting the jobs UI: theme.light: accentContrast #ffffff on accent #eeeeee is 1.16:1, below 4.5:1 (primary buttons, accent badges)",
        ),
      );
      warn.mockClear();
      act(() => ui.setTheme({ dark: { accent: "#111111" } }));
      await waitFor(() =>
        expect(
          messages().some((message) =>
            message.startsWith("setTheme: theme.dark: "),
          ),
        ).toBe(true),
      );
      // Negative control: a readable accent warns about nothing, once the
      // check has had the time it took above.
      warn.mockClear();
      mount(hostElement("readable"), {
        theme: { light: { accent: "#0f766e" } },
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("refuses a bad theme with a TypeError before mounting, and setTheme leaves the theme as it was", () => {
    serveApi();
    const element = hostElement();
    expect(() =>
      mountJobsApp(element, {
        apiBase: "/jobs-api",
        basePath: "/jobs",
        theme: { light: { accent: "teal" } },
      }),
    ).toThrow(
      new TypeError(
        'mounting the jobs UI: theme.light.accent must be a colour as "#rgb" or "#rrggbb"',
      ),
    );
    expect(element.children, "nothing mounted").toHaveLength(0);
    expect(() =>
      mountJobsApp(element, {
        apiBase: "/jobs-api",
        basePath: "/jobs",
        theme: "blue" as never,
      }),
    ).toThrow(
      'mounting the jobs UI: theme must be "inherit", "system", "light", "dark" or { mode?, light?, dark? }',
    );
    const ui = mount(element, { theme });
    const root = rootOf(element);
    expect(() => ui.setTheme({ mode: "blue" as never })).toThrow(
      new TypeError(
        'setTheme: theme.mode must be "inherit", "system", "light" or "dark"',
      ),
    );
    expect(root.dataset.theme).toBe("light");
    expect(root.style.getPropertyValue("--accent")).toBe("#0f766e");
  });
});

describe("requests from the host", () => {
  it("carry the host's headers (per request) and credentials beside the client's own", async () => {
    const api = serveApi();
    let token = "t1";
    const element = hostElement();
    const ui = mount(element, {
      headers: () => ({ authorization: `Bearer ${token}` }),
      credentials: "include",
      csrfHeader: "x-jobs-csrf",
    });
    await within(rootOf(element)).findByTestId("overview", {}, LOADED);
    const meta = api.calls.find((call) => call.path === "/meta")!;
    expect(meta.headers.authorization).toBe("Bearer t1");
    expect(meta.headers.accept).toBe("application/json");
    expect(meta.credentials).toBe("include");
    token = "t2";
    // A later request asks headers() again.
    act(() => ui.navigate("/queues"));
    await within(rootOf(element)).findByTestId("queues-list", {}, LOADED);
    const queues = api.calls.findLast((call) => call.path === "/queues")!;
    expect(queues.headers.authorization).toBe("Bearer t2");
    expect(queues.credentials).toBe("include");
  });

  it("calls onUnauthorized with the status of a 401, once, instead of redirecting", async () => {
    serveApi({
      "GET /meta": {
        status: 401,
        body: {
          code: "UNAUTHORIZED",
          status: 401,
          title: "Unauthorized",
          type: "urn:x",
        },
      },
    });
    const statuses: number[] = [];
    const element = hostElement();
    mount(element, {
      onUnauthorized: (status) => statuses.push(status),
      unauthorized: {
        redirectTo: "/login",
        returnParam: "returnTo",
        statuses: [401],
      },
    });
    await waitFor(() => expect(statuses).toEqual([401]), LOADED);
    // The kit's redirect never ran: the browser is still on the UI.
    expect(window.location.pathname).toBe("/jobs");
  });
});

describe("unauthorized and csrfHeader in the server function's shape", () => {
  it("redirects a 401 to redirectTo?returnTo=, for { redirectTo } alone (#1244)", async () => {
    serveApi({
      "GET /meta": {
        status: 401,
        body: {
          code: "UNAUTHORIZED",
          status: 401,
          title: "Unauthorized",
          type: "urn:x",
        },
      },
    });
    const assign = spyOn(window.location, "assign").mockImplementation(
      () => {},
    );
    try {
      // What a page written in plain JavaScript passes: no returnParam, no statuses.
      mount(hostElement(), {
        unauthorized: JSON.parse('{ "redirectTo": "/login" }') as never,
      });
      await waitFor(() => expect(assign).toHaveBeenCalledTimes(1), LOADED);
      expect(assign).toHaveBeenCalledWith("/login?returnTo=%2Fjobs");
    } finally {
      assign.mockRestore();
    }
  });

  it("puts the resolved option and header in the config; false is no header", () => {
    const config = mountConfig(
      {
        apiBase: "/jobs-api",
        basePath: "/jobs",
        csrfHeader: false,
        unauthorized: { redirectTo: "/login", returnParam: false },
      },
      "none",
    );
    expect(config.csrfHeader).toBeNull();
    expect(config.unauthorized).toEqual({
      redirectTo: "/login",
      returnParam: null,
      statuses: [401],
    });
  });

  it("refuses a bad unauthorized or csrfHeader with a TypeError, mounting nothing", () => {
    const element = hostElement();
    const base = { apiBase: "/jobs-api", basePath: "/jobs" };
    expect(() =>
      mountJobsUi(element, {
        ...base,
        unauthorized: { redirectTo: "javascript:alert(1)" },
      }),
    ).toThrow(
      new TypeError(
        `mountJobsUi: unauthorized.redirectTo must be a path starting with "/" or an absolute http: or https: URL`,
      ),
    );
    expect(() =>
      mountJobsUi(element, { ...base, csrfHeader: "x csrf" }),
    ).toThrow(
      new TypeError("mountJobsUi: csrfHeader must be a header name or false"),
    );
    expect(element.children, "nothing mounted").toHaveLength(0);
  });
});

describe("sections", () => {
  it("puts every section's key in the config, each on unless false", () => {
    const config = mountConfig(
      {
        apiBase: "/jobs-api",
        basePath: "/jobs",
        sections: { queues: false, manage: undefined },
      },
      "none",
    );
    expect(config.sections).toEqual({
      manage: true,
      docs: true,
      summoning: true,
      overview: true,
      queues: false,
      workers: true,
      providers: true,
      runners: true,
      events: true,
    });
  });
});

describe("brand", () => {
  it("puts the checked brand in the config; none is null", () => {
    const base = { apiBase: "/jobs-api", basePath: "/jobs" };
    expect(
      mountConfig({ ...base, brand: { name: "Acme", homeUrl: "/" } }, "full")
        .brand,
    ).toEqual({ name: "Acme", logo: null, logoDark: null, homeUrl: "/" });
    expect(mountConfig(base, "none").brand).toBeNull();
  });

  it("draws the brand with shell full, and nothing with the default none", async () => {
    serveApi({});
    const brand = { name: "Acme", logo: "/brand/logo.svg" };
    const framed = hostElement("framed");
    mount(framed, { shell: "full", brand });
    const mark = await within(rootOf(framed)).findByTestId("brand", {}, LOADED);
    expect(mark.textContent).toBe("Acme");
    const bare = hostElement("bare");
    mount(bare, { brand });
    await within(rootOf(bare)).findByTestId("overview", {}, LOADED);
    expect(within(rootOf(bare)).queryAllByTestId("brand")).toHaveLength(0);
  });

  it("refuses a bad brand with a TypeError, mounting nothing", () => {
    const element = hostElement();
    expect(() =>
      mountJobsUi(element, {
        apiBase: "/jobs-api",
        basePath: "/jobs",
        brand: { name: "Acme", logo: "https://cdn.example/a.svg" },
      }),
    ).toThrow(
      new TypeError(
        "mountJobsUi: brand.logo must be a path on this origin or a data:image/svg+xml URL (the pages' CSP allows images from nowhere else)",
      ),
    );
    expect(element.children, "nothing mounted").toHaveLength(0);
  });
});

/** A `fetch` as the clients call it. */
type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** Makes the page's `fetch` fail the test if anything calls it; returns the spy. */
function refusePageFetch() {
  const spy = spyOn(globalThis, "fetch").mockImplementation((() =>
    Promise.reject(
      new Error("the page's fetch was called"),
    )) as unknown as typeof fetch);
  restoreFetch = () => spy.mockRestore();
  return spy;
}

/**
 * A stand-in for what `createEncryptor()` returns: its `"~fetch"` loads a
 * "sender" that marks each request (`x-sealed`) and sends it on as
 * `encryptedFetch()` does, a `Request` through the `fetch` it was given,
 * else the page's.
 */
function fakeEncryptor(loadFails = 0) {
  const loads: (
    { fetch?: (request: Request) => Promise<Response> } | undefined
  )[] = [];
  let failures = loadFails;
  const encryptor = {
    "~fetch": (options?: {
      fetch?: (request: Request) => Promise<Response>;
    }) => {
      loads.push(options);
      if (failures > 0) {
        failures -= 1;
        return Promise.reject(new Error("the chunk did not load"));
      }
      return Promise.resolve((input: string, init: RequestInit = {}) => {
        const headers = new Headers(init.headers);
        headers.set("x-sealed", "1");
        const request = new Request(new URL(input, "http://localhost").href, {
          ...init,
          headers,
        });
        return options?.fetch === undefined
          ? globalThis.fetch(input, {
              ...init,
              headers: Object.fromEntries(headers.entries()),
            })
          : options.fetch(request);
      });
    },
    "~channel": () => Promise.reject(new Error("no channel here")),
  };
  return { encryptor, loads };
}

describe("the host's fetch and encryptor", () => {
  it("sends every API request through the host's fetch, none through the page's", async () => {
    const api = mockFetch(defaultHandlers());
    const pageFetch = refusePageFetch();
    const seen: string[] = [];
    const element = hostElement();
    const ui = mount(element, {
      headers: () => ({ authorization: "Bearer h" }),
      credentials: "include",
      fetch: (input, init) => {
        seen.push(`${init.method ?? "GET"} ${input}`);
        return api.fetch(input, init);
      },
    });
    const root = rootOf(element);
    await within(root).findByTestId("overview", {}, LOADED);
    act(() => ui.navigate("/queues"));
    await within(root).findByTestId("queues-list", {}, LOADED);
    act(() => ui.navigate("/workers"));
    await within(root).findByTestId("workers-list", {}, LOADED);
    expect(pageFetch).not.toHaveBeenCalled();
    expect(seen.length).toBeGreaterThan(3);
    expect(seen).toHaveLength(api.calls.length);
    expect(seen).toContain("GET /jobs-api/meta");
    expect(seen).toContain("GET /jobs-api/queues");
    expect(seen).toContain("GET /jobs-api/workers");
    // After the UI's own headers and the host's, with the host's credentials.
    for (const call of api.calls) {
      expect(call.headers.authorization).toBe("Bearer h");
      expect(call.headers.accept).toBe("application/json");
      expect(call.credentials).toBe("include");
    }
  });

  it("with an encryptor, loads its sender once and sends every request through it, then through the host's fetch", async () => {
    const api = mockFetch(defaultHandlers());
    const pageFetch = refusePageFetch();
    const { encryptor, loads } = fakeEncryptor();
    const hostCalls: string[] = [];
    const element = hostElement();
    const ui = mount(element, {
      encryptor,
      fetch: (input, init) => {
        hostCalls.push(input);
        return api.fetch(input, init);
      },
    });
    const root = rootOf(element);
    await within(root).findByTestId("overview", {}, LOADED);
    act(() => ui.navigate("/queues"));
    await within(root).findByTestId("queues-list", {}, LOADED);
    expect(pageFetch).not.toHaveBeenCalled();
    expect(loads).toHaveLength(1);
    expect(typeof loads[0]?.fetch).toBe("function");
    expect(api.calls.length).toBeGreaterThan(2);
    for (const call of api.calls) {
      expect(call.headers["x-sealed"]).toBe("1");
      expect(call.headers.accept).toBe("application/json");
    }
    // The host's fetch is given the sealed request's address, as a string.
    expect(hostCalls).toContain("http://localhost/jobs-api/meta");
  });

  it("with an encryptor alone, sends the encrypted requests through the page's fetch", async () => {
    const api = serveApi();
    const { encryptor, loads } = fakeEncryptor();
    const element = hostElement();
    mount(element, { encryptor });
    await within(rootOf(element)).findByTestId("overview", {}, LOADED);
    expect(loads).toEqual([undefined]);
    expect(api.calls.length).toBeGreaterThan(0);
    for (const call of api.calls) expect(call.headers["x-sealed"]).toBe("1");
  });

  it("with an encryptor, opens the live socket through it, encrypted, once the API's socket is", async () => {
    FakeSocket.instances = [];
    const opened: (readonly string[])[] = [];
    const encryptor = {
      ...fakeEncryptor().encryptor,
      "~channel": () =>
        Promise.resolve((url: string, protocols: readonly string[]) => {
          opened.push(protocols);
          return new FakeSocket(url, [...protocols]) as never;
        }),
    };
    for (const encrypted of [false, true]) {
      const meta = metaFixture();
      serveApi({
        "GET /meta": {
          body: { ...meta, websocket: { ...meta.websocket!, encrypted } },
        },
      });
      const element = hostElement(`host-${encrypted}`);
      let ui: MountedUi | undefined;
      act(() => {
        ui = mountJobsApp(
          element,
          { apiBase: "/jobs-api", basePath: "/jobs", encryptor },
          // A plain socket would be a FakeSocket too, and counted below.
          { live: { WebSocket: FakeSocket, random: () => 0 }, retry: false },
        );
      });
      mounted.push(ui!);
      await within(rootOf(element)).findByTestId("overview", {}, LOADED);
      if (encrypted) {
        await waitFor(() => expect(opened).toHaveLength(1));
        expect(opened[0]).toEqual(["bun-jobs.v1.encrypted"]);
      } else {
        await Bun.sleep(20);
        expect(opened, "encrypted sockets").toHaveLength(0);
      }
      // Every socket made is the encryptor's: none was plain.
      expect(FakeSocket.instances).toHaveLength(opened.length);
      act(() => ui!.unmount());
      restoreFetch?.();
      restoreFetch = undefined;
    }
  });

  it("negative control: without them, the page's fetch sends, unmarked", async () => {
    const api = serveApi();
    const element = hostElement();
    mount(element);
    await within(rootOf(element)).findByTestId("overview", {}, LOADED);
    expect(api.calls.length).toBeGreaterThan(0);
    for (const call of api.calls)
      expect(call.headers["x-sealed"], "the x-sealed header").toBeUndefined();
  });

  it("loads the sender again after a load failed", async () => {
    const api = mockFetch(defaultHandlers());
    const { encryptor, loads } = fakeEncryptor(1);
    const send = mountFetch({ encryptor, fetch: api.fetch as Fetch });
    await expect(send("/jobs-api/meta", { method: "GET" })).rejects.toThrow(
      "the chunk did not load",
    );
    const response = await send("/jobs-api/meta", { method: "GET" });
    expect(response.status).toBe(200);
    expect(loads).toHaveLength(2);
  });

  it("hands the host's fetch the encrypted request as (url, init), its body as bytes", async () => {
    const received: { input: string; init: RequestInit }[] = [];
    const { encryptor } = fakeEncryptor();
    const send = mountFetch({
      encryptor,
      headers: () => ({ "x-host": "h" }),
      fetch: (input, init) => {
        received.push({ input, init });
        return Promise.resolve(new Response("{}", { status: 200 }));
      },
    });
    const controller = new AbortController();
    await send("/jobs-api/queues/emails/pause", {
      method: "POST",
      headers: { "content-type": "application/json", "x-jobs-csrf": "1" },
      body: '{"a":1}',
      signal: controller.signal,
    });
    expect(received).toHaveLength(1);
    const [{ input, init }] = received;
    expect(input).toBe("http://localhost/jobs-api/queues/emails/pause");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "x-sealed": "1",
      "x-host": "h",
      "x-jobs-csrf": "1",
    });
    expect(init.body).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(init.body as Uint8Array)).toBe('{"a":1}');
    expect(init.signal).toBeDefined();
  });

  it("refuses a fetch that is not a function and an encryptor that cannot encrypt a request, with a TypeError", () => {
    const options = { apiBase: "/jobs-api", basePath: "/jobs" };
    expect(() =>
      mountJobsUi(hostElement(), {
        ...options,
        fetch: "fetch" as unknown as Fetch,
      }),
    ).toThrow("mounting the jobs UI: fetch must be a function");
    for (const encryptor of [
      {},
      null,
      globalThis.fetch,
      { encrypt: () => "" },
    ]) {
      expect(() =>
        mountJobsUi(hostElement(), {
          ...options,
          encryptor: encryptor as unknown as JobsMountOptions["encryptor"],
        }),
      ).toThrow(
        "mounting the jobs UI: encryptor must be what createEncryptor() of @bunnery/encryption returns",
      );
    }
    expect(
      document.querySelectorAll("[data-bun-ui]"),
      "mount roots",
    ).toHaveLength(0);
  });
});

describe("history", () => {
  it("by default pushes the page's history, and navigate() shows a screen", async () => {
    serveApi();
    const element = hostElement();
    const ui = mount(element);
    const root = rootOf(element);
    await within(root).findByTestId("overview", {}, LOADED);
    act(() => ui.navigate("/queues"));
    expect(window.location.pathname).toBe("/jobs/queues");
    await within(root).findByTestId("queues-list", {}, LOADED);
    act(() => {
      window.history.pushState(null, "", "/jobs");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await within(root).findByTestId("overview", {}, LOADED);
  });

  it("with onNavigate hands navigations to the host and leaves the page's URL alone", async () => {
    serveApi();
    const calls: [string, boolean][] = [];
    const element = hostElement();
    const ui = mount(element, {
      shell: "tabs",
      onNavigate: (path, { replace }) => calls.push([path, replace]),
    });
    const root = rootOf(element);
    const tabs = await within(root).findByTestId("section-tabs", {}, LOADED);
    act(() => {
      within(tabs).getByRole("link", { name: "Queues" }).click();
    });
    expect(calls).toEqual([["/jobs/queues", false]]);
    expect(window.location.pathname).toBe("/jobs");
    // The UI shows the screen at once.
    await within(root).findByTestId("queues-list", {}, LOADED);
    // The host's own navigation back.
    act(() => ui.navigate("/"));
    await within(root).findByTestId("overview", {}, LOADED);
    expect(calls).toHaveLength(1);
  });

  it("renders nothing for a URL outside its basePath (the host's page)", async () => {
    serveApi();
    window.history.replaceState(null, "", "/elsewhere");
    const element = hostElement();
    mount(element);
    const root = rootOf(element);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(within(root).queryByTestId("app-ready")).toBeNull();
    expect(within(root).queryByText(/not found/i)).toBeNull();
  });
});

describe("teardown and more than one mount", () => {
  it("unmount() removes the root; a second call does nothing", async () => {
    serveApi();
    const element = hostElement();
    const ui = mount(element);
    await within(rootOf(element)).findByTestId("overview", {}, LOADED);
    act(() => ui.unmount());
    expect(element.children, "the host's children").toHaveLength(0);
    act(() => ui.unmount());
    act(() => ui.navigate("/queues"));
    expect(element.children, "the host's children").toHaveLength(0);
  });

  it("two mounts on one page each render in their own root", async () => {
    serveApi();
    const first = hostElement("first");
    const second = hostElement("second");
    mount(first);
    mount(second, { shell: "tabs" });
    await within(rootOf(first)).findByTestId("overview", {}, LOADED);
    await within(rootOf(second)).findByTestId("section-tabs", {}, LOADED);
    expect(
      within(rootOf(first)).queryAllByTestId("section-tabs"),
      "tabs in the first",
    ).toHaveLength(0);
    expect(page().getAllByTestId("app-ready")).toHaveLength(2);
  });

  it("mounts again into the same element after an unmount", async () => {
    serveApi();
    const element = hostElement();
    const ui = mount(element);
    await within(rootOf(element)).findByTestId("overview", {}, LOADED);
    act(() => ui.unmount());
    mount(element);
    await within(rootOf(element)).findByTestId("overview", {}, LOADED);
  });
});

describe("the published declaration", () => {
  it("is the entry's own type (lib/jobs/mount.ts)", () => {
    const declared: typeof DeclaredJobs = mountJobsUi;
    expect(declared).toBe(mountJobsUi);
    // Negative control: a function of another shape is refused.
    // @ts-expect-error the declaration takes (element, options) and returns MountedUi
    const wrong: typeof DeclaredJobs = (element: string) => element;
    expect(typeof wrong).toBe("function");
  });
});

describe("the host's side menu", () => {
  const FR = {
    "jobs.sections.queues": "Files d'attente",
    "jobs.sections.workers": "Travailleurs",
  };

  it("is told each section's name in the language shown, the same as sectionLabels() and jobsSectionLabels()", async () => {
    serveApi();
    const element = hostElement();
    const told: Readonly<Record<string, string>>[] = [];
    const locales: string[] = [];
    let ui: ReturnType<typeof mountJobsApp> | undefined;
    await act(async () => {
      ui = mountJobsApp(
        element,
        {
          apiBase: "/jobs-api",
          basePath: "/jobs",
          shell: "tabs",
          locale: "fr",
          messages: { fr: FR },
          onSectionLabels: (labels) => told.push(labels),
          onLocaleChange: (locale) => locales.push(locale),
        },
        { live: { disabled: true }, retry: false },
      );
    });
    mounted.push(ui!);
    const tabs = await within(rootOf(element)).findByTestId(
      "section-tabs",
      {},
      LOADED,
    );
    await waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]).toEqual(jobsSectionLabels(FR));
    expect(told[0]).toMatchObject({
      overview: "Overview",
      queues: "Files d'attente",
      workers: "Travailleurs",
    });
    expect(Object.keys(told[0]!)).toEqual([
      "overview",
      "queues",
      "workers",
      "summoning",
      "providers",
      "runners",
      "events",
      "docs",
    ]);
    expect(ui!.sectionLabels()).toEqual(told[0]!);
    expect(locales).toEqual(["fr"]);
    // The host's menu and the UI's own tabs say the same.
    const names = within(tabs)
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(names).toContain("Files d'attente");
  });
});
