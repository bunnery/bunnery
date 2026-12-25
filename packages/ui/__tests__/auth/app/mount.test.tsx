/**
 * The sign-in pages in a host's page: `mountAuthUi` (the prebuilt mount's
 * core) and `<AuthUi>` (the host-React embed), over a stand-in for
 * better-auth. Each renders the pages in a `<div data-bun-ui="auth">` under
 * the host's element; the configuration is given or read from
 * `config.json` (a loading card, then a retry when it fails); `navigate()`
 * moves between pages without a page load; signing in calls the host's
 * `onSignedIn` instead of leaving the page; and the options are refused
 * with a `TypeError` naming what is wrong.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import type { FakeHandler } from "./fakeApi";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { act, fireEvent, page, render, setupDom, visit, waitFor } from "./dom";
import { fakeApi, sessionOf } from "./fakeApi";
import { fixtureConfig } from "./fixtures";

setupDom();

const { mountAuthApp } = await import("../../../app/auth/mountApp");
const { AuthUi } = await import("../../../app/auth/embed");

let mounted: MountedUi | null = null;
let host: HTMLElement;
let left: string[] = [];
let realAssign: ((url: string | URL) => void) | null = null;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  left = [];
  realAssign ??= window.location.assign.bind(window.location);
  Object.defineProperty(window.location, "assign", {
    configurable: true,
    value: mock((target: string | URL) => {
      left.push(String(target));
    }),
  });
});

afterEach(async () => {
  await act(async () => mounted?.unmount());
  mounted = null;
  host.remove();
  Object.defineProperty(window.location, "assign", {
    configurable: true,
    value: realAssign,
  });
});

/** A stand-in for better-auth, nobody signed in, with `routes` on top. */
function api(routes: Record<string, FakeHandler> = {}) {
  return fakeApi({
    "GET /get-session": () => ({ body: null }),
    "GET /auth/config.json": () => ({ body: fixtureConfig() }),
    ...routes,
  });
}

/** The field labelled `label`. */
function field(label: string): HTMLInputElement {
  return page().getByLabelText(
    new RegExp(`^${label}\\s*\\*?$`),
  ) as HTMLInputElement;
}

describe("mountAuthUi", () => {
  it("renders the sign-in page in its own root, moves without a page load, and leaves nothing behind", async () => {
    visit("/auth/sign-in");
    const stub = api();
    await act(async () => {
      mounted = mountAuthApp(host, {
        config: fixtureConfig(),
        fetch: (input, init) => stub.fetch(input, init),
        theme: "dark",
      });
    });
    const root = host.querySelector<HTMLElement>('[data-bun-ui="auth"]');
    expect(root).not.toBeNull();
    expect(root!.getAttribute("data-theme")).toBe("dark");
    await waitFor(() =>
      expect(page().getByRole("heading", { name: "Sign in" })).toBeTruthy(),
    );
    await act(async () => mounted!.navigate("/sign-up"));
    await waitFor(() => expect(location.pathname).toBe("/auth/sign-up"));
    await waitFor(() =>
      expect(
        page().getByRole("heading", { name: "Create your account" }),
      ).toBeTruthy(),
    );
    expect(left).toEqual([]);
    await act(async () => mounted!.unmount());
    mounted = null;
    expect(host.querySelector('[data-bun-ui="auth"]')).toBeNull();
  });

  it("reads config.json first, under a loading card, and retries when it fails", async () => {
    visit("/auth/sign-in");
    let fail = true;
    const stub = api({
      "GET /auth/config.json": () =>
        fail ? { status: 503, body: {} } : { body: fixtureConfig() },
    });
    await act(async () => {
      mounted = mountAuthApp(host, {
        configUrl: "/auth/config.json",
        fetch: (input, init) => stub.fetch(input, init),
      });
    });
    await waitFor(() =>
      expect(
        page().getByRole("heading", {
          name: "The sign-in pages couldn't load",
        }),
      ).toBeTruthy(),
    );
    fail = false;
    const before = stub.bodies("GET /auth/config.json").length;
    await act(async () => {
      fireEvent.click(page().getByRole("button", { name: "Try again" }));
    });
    await waitFor(() =>
      expect(page().getByRole("heading", { name: "Sign in" })).toBeTruthy(),
    );
    // One more read for the retry (StrictMode may have read twice at first).
    expect(stub.bodies("GET /auth/config.json")).toHaveLength(before + 1);
  });

  it("calls onSignedIn with where the person goes, instead of a page load", async () => {
    visit("/auth/sign-in?returnTo=%2Fdashboard");
    const onSignedIn = mock((_detail: { target: string }) => {});
    const stub = api({
      "POST /sign-in/email": () => ({ body: { redirect: false, token: "t" } }),
    });
    await act(async () => {
      mounted = mountAuthApp(host, {
        config: fixtureConfig(),
        fetch: (input, init) => stub.fetch(input, init),
        onSignedIn,
      });
    });
    await waitFor(() => expect(field("Password")).toBeTruthy());
    await act(async () => {
      fireEvent.change(field("E-mail"), {
        target: { value: "jane@example.com" },
      });
      fireEvent.change(field("Password"), {
        target: { value: "secret-password" },
      });
    });
    await act(async () => {
      fireEvent.click(page().getByRole("button", { name: "Sign in" }));
    });
    await waitFor(() =>
      expect(onSignedIn.mock.calls).toEqual([[{ target: "/dashboard" }]]),
    );
    expect(left).toEqual([]);
  });

  it("without onSignedOut, leaves for afterSignOut with a page load", async () => {
    visit("/auth/sign-out");
    const stub = api({
      "GET /get-session": () => sessionOf("jane@example.com"),
      "POST /sign-out": () => ({ body: { success: true } }),
    });
    await act(async () => {
      mounted = mountAuthApp(host, {
        config: fixtureConfig({ afterSignOut: "/goodbye" }),
        fetch: (input, init) => stub.fetch(input, init),
      });
    });
    await waitFor(() =>
      expect(page().getByRole("button", { name: "Sign out" })).toBeTruthy(),
    );
    await act(async () => {
      fireEvent.click(page().getByRole("button", { name: "Sign out" }));
    });
    await waitFor(() => expect(left).toEqual(["/goodbye"]));
  });

  it("refuses options it cannot use, naming them", () => {
    const fetch = api().fetch;
    expect(() => mountAuthApp(host, { fetch })).toThrow(
      "mountAuthUi: give exactly one of config (authUi()'s configuration) and configUrl (its config.json)",
    );
    expect(() =>
      mountAuthApp(host, {
        config: fixtureConfig(),
        configUrl: "/auth/config.json",
      }),
    ).toThrow(TypeError);
    expect(() =>
      mountAuthApp(host, {
        config: { version: 2 } as unknown as ReturnType<typeof fixtureConfig>,
      }),
    ).toThrow(
      "mountAuthUi: config is not authUi()'s configuration: Unsupported UI configuration version 2 (expected 1).",
    );
    expect(() =>
      mountAuthApp(host, {
        config: fixtureConfig(),
        onSignedIn: "/home" as unknown as () => void,
      }),
    ).toThrow("mountAuthUi: onSignedIn must be a function");
    expect(host.querySelector('[data-bun-ui="auth"]')).toBeNull();
  });
});

describe("<AuthUi>", () => {
  it("renders the pages in the host's React, following the host's router", async () => {
    visit("/account/sign-in");
    const stub = api();
    const moves: string[] = [];
    const view = render(
      <AuthUi
        config={fixtureConfig()}
        basePath="/account"
        fetch={(input, init) => stub.fetch(input, init)}
        onNavigate={(path) => moves.push(path)}
        location="/account/sign-in"
      />,
    );
    await waitFor(() =>
      expect(page().getByRole("heading", { name: "Sign in" })).toBeTruthy(),
    );
    expect(
      document
        .querySelector('[data-bun-ui="auth"]')
        ?.contains(page().getByRole("heading", { name: "Sign in" })),
    ).toBe(true);
    // A link inside the pages is handed to the host's router.
    await act(async () => {
      fireEvent.click(page().getByRole("link", { name: "Create one" }));
    });
    expect(moves).toEqual(["/account/sign-up"]);
    // The host's router moves; the pages follow.
    view.rerender(
      <AuthUi
        config={fixtureConfig()}
        basePath="/account"
        fetch={(input, init) => stub.fetch(input, init)}
        onNavigate={(path) => moves.push(path)}
        location="/account/sign-up"
      />,
    );
    await waitFor(() =>
      expect(
        page().getByRole("heading", { name: "Create your account" }),
      ).toBeTruthy(),
    );
    view.unmount();
    expect(document.querySelector('[data-bun-ui="auth"]')).toBeNull();
  });

  it("throws a TypeError naming the component for a missing configuration", () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      expect(() => render(<AuthUi />)).toThrow(
        "AuthUi: give exactly one of config (authUi()'s configuration) and configUrl (its config.json)",
      );
    } finally {
      console.error = quiet;
    }
  });
});
