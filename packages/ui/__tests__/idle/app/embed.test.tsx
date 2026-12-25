/**
 * `<IdleTimeout>` (`@bunnery/ui/idle/embed`, bunnery/bunnery#1219) in the
 * DOM, rendered by the host's own React (here the repo's, through Testing
 * Library, as a host app's would be), over a fake control plane's session
 * routes: it asks `GET /session` at once; the host's children render only
 * from the first answer, leave the document while locked and come back with
 * what was typed; the screens render in a scoped `<div data-bun-ui="idle">`
 * outside the host's tree; the lock screen shows the field `unlockWith`
 * names, a wrong unlock with the tries left, a right one; signing out;
 * `useIdleTimeout()` (covered, report, refused); `onCoveredChange`; the
 * theme; unmounting; and the option checks.
 */
import type {
  IdleTimeout as DeclaredComponent,
  IdleTimeoutHandle,
  IdleTimeoutProps,
  useIdleTimeout as DeclaredHook,
} from "../../../lib/idle/embed";
import type { FakeIdleSetting } from "../../kit/app/idleServer";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  spyOn,
} from "bun:test";
import { useState } from "react";
import { settle } from "../../kit/app/idleServer";
import {
  act,
  cleanup,
  fireEvent,
  page,
  render,
  setupDom,
} from "../../kit/app/dom";
import { FakeControlPlane } from "./controlPlane";

setupDom();

/** Loaded after the DOM exists: react-dom decides at evaluation whether one does. */
const { IdleTimeout, useIdleTimeout } = await import("../../../app/idle/embed");

// The app's component and hook are what the published types declare.
const typedComponent: typeof DeclaredComponent = IdleTimeout;
const typedHook: typeof DeclaredHook = useIdleTimeout;
void typedComponent;
void typedHook;

const MINUTE = 60_000;
const BASE = "/admin/v1/consoles/security/api";

beforeAll(() => {
  render(<div />);
  cleanup();
});

/** Undoes what a test set up. */
const undo: (() => void)[] = [];

/** Fake timers for each test of the calling `describe`, real again before the harness's own clean-up. */
function fakeTimers(): void {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    for (const step of undo.splice(0).reverse()) step();
    cleanup();
    jest.useRealTimers();
  });
}

/** The last handle the host's component saw. */
let handle: IdleTimeoutHandle | null = null;

/** The host's app: a heading, a field, and the handle in use. */
function HostApp() {
  handle = useIdleTimeout();
  const [note, setNote] = useState("");
  return (
    <div data-testid="host-app">
      <h1>Customers</h1>
      <input
        aria-label="Note"
        data-testid="note"
        placeholder="A note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <span data-testid="covered">{String(handle?.covered)}</span>
    </div>
  );
}

/** What a test rendered. */
interface Rendered {
  /** The fake control plane. */
  plane: FakeControlPlane;
  /** `onCoveredChange`'s calls. */
  covered: boolean[];
  /** `onSignedOut`'s calls. */
  signedOut: number;
  /** Re-renders with other props. */
  rerender: (props: Partial<IdleTimeoutProps>) => void;
  /** Unmounts. */
  unmount: () => void;
}

/** Renders the host's app inside `<IdleTimeout>` over a fake control plane with `setting`. */
function renderEmbed(
  setting: Partial<FakeIdleSetting> | null = {},
  props: Partial<IdleTimeoutProps> = {},
): Rendered {
  const plane = new FakeControlPlane(BASE, setting);
  const result: Rendered = {
    plane,
    covered: [],
    signedOut: 0,
    rerender: () => {},
    unmount: () => {},
  };
  const element = (more: Partial<IdleTimeoutProps>) => (
    <IdleTimeout
      apiBase={BASE}
      appName="Back office"
      who="Ada Obi (ada@example.com)"
      fetch={plane.fetch}
      onCoveredChange={(out) => result.covered.push(out)}
      onSignedOut={() => (result.signedOut += 1)}
      {...props}
      {...more}
    >
      <HostApp />
    </IdleTimeout>
  );
  const { rerender, unmount } = render(element({}));
  result.rerender = (more) => rerender(element(more));
  result.unmount = unmount;
  return result;
}

/** Lets answers and React settle. */
async function flush(): Promise<void> {
  await act(async () => {
    await settle();
  });
}

/** Moves the fake clock by `ms`, settling every `step`. */
async function advance(ms: number, step = 1_000): Promise<void> {
  for (let left = ms; left > 0; left -= step) {
    act(() => {
      jest.advanceTimersByTime(Math.min(step, left));
    });
    await flush();
  }
}

/** To the popup (14 minutes on the default setting). */
async function toWarning(): Promise<void> {
  await advance(13 * MINUTE + 50_000, 30_000);
  await advance(10_000, 250);
}

/** To zero (15 minutes on the default setting). */
async function toZero(): Promise<void> {
  await toWarning();
  await advance(MINUTE, 250);
}

/**
 * Waits until the screens' root shows `lang`, on real time: a built-in
 * language is a chunk loaded by a dynamic import, which the fake clock does
 * not move, so the test turns real timers back on first (the rest of it
 * needs no countdown).
 */
async function untilLang(lang: string): Promise<void> {
  jest.useRealTimers();
  for (let tries = 0; tries < 200; tries++) {
    if (root()?.lang === lang) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

/** Types `value` into `input`. */
function type(input: HTMLElement, value: string): void {
  fireEvent.change(input, { target: { value } });
}

/** The screens' root. */
function root(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-bun-ui="idle"]');
}

/** The host's app, when it is in the document. */
function hostApp(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="host-app"]');
}

describe("<IdleTimeout>: the first answer", () => {
  fakeTimers();

  it("asks GET /session at once, renders the host's app from the first answer, and keeps its screens in a scoped root outside it", async () => {
    const { plane, covered } = renderEmbed();
    expect(plane.requests[0]).toMatchObject({
      method: "GET",
      path: "/session",
    });
    expect(hostApp()).toBeNull();
    expect(root()?.textContent).toContain("Opening Back office");
    await flush();
    expect(hostApp()).not.toBeNull();
    expect(root()?.parentElement).toBe(document.body);
    expect(root()!.contains(hostApp())).toBe(false);
    expect(hostApp()!.closest('[data-bun-ui="idle"]')).toBeNull();
    expect(page().getByTestId("covered").textContent).toBe("false");
    expect(covered).toEqual([true, false]);
  });

  it("an API without the session routes: the host's app shows and nothing is tracked", async () => {
    const plane = new FakeControlPlane("/elsewhere");
    render(
      <IdleTimeout
        apiBase={BASE}
        fetch={plane.fetch}
      >
        <HostApp />
      </IdleTimeout>,
    );
    await flush();
    expect(hostApp()).not.toBeNull();
    await advance(20 * MINUTE, MINUTE);
    expect(hostApp()).not.toBeNull();
    expect(handle?.covered).toBe(false);
  });
});

describe("<IdleTimeout>: the warning and the lock", () => {
  fakeTimers();

  it("Stay signed in, in the scoped root, with the CSRF header", async () => {
    const { plane } = renderEmbed();
    await flush();
    await toWarning();
    const popup = page().getByTestId("idle-warning") as HTMLDialogElement;
    expect(popup.open).toBe(true);
    expect(root()!.contains(popup)).toBe(true);
    fireEvent.click(page().getByRole("button", { name: "Stay signed in" }));
    await flush();
    const confirm = plane
      .to("/session/activity")
      .find((request) => (request.body?.kinds as string[]).includes("confirm"));
    expect(confirm?.headers["x-bun-security-csrf"]).toBe("1");
    expect(popup.open).toBe(false);
  });

  it("locks: the host's app leaves the document, a wrong password says the tries left, the right one brings it back as it was", async () => {
    const { covered } = renderEmbed({ onExpire: "lock" });
    await flush();
    type(page().getByTestId("note"), "half-typed note");
    await toZero();
    expect(hostApp()).toBeNull();
    expect(covered).toEqual([true, false, true]);
    const lock = page().getByTestId("idle-lock");
    expect(root()!.contains(lock)).toBe(true);
    expect(lock.textContent).toContain("Back office is locked");
    const password = page().getByLabelText(/Password/) as HTMLInputElement;
    expect(password.autocomplete).toBe("current-password");
    expect(page().queryByLabelText(/Authenticator code/)).toBeNull();

    type(password, "wrong");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await flush();
    expect(page().getByTestId("idle-lock-failure").textContent).toBe(
      "That did not match. 4 tries left.",
    );
    type(page().getByLabelText(/Password/), "correct horse");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await advance(400, 100);
    expect(hostApp()).not.toBeNull();
    expect((page().getByTestId("note") as HTMLInputElement).value).toBe(
      "half-typed note",
    );
    expect(covered).toEqual([true, false, true, false]);
  });

  it("the authenticator code alone when unlockWith is totp", async () => {
    const { plane } = renderEmbed({ onExpire: "lock", unlockWith: "totp" });
    await flush();
    await toZero();
    expect(page().queryByLabelText(/Password/)).toBeNull();
    const code = page().getByLabelText(
      /Authenticator code/,
    ) as HTMLInputElement;
    expect(code.inputMode).toBe("numeric");
    expect(code.autocomplete).toBe("one-time-code");
    type(code, "123456");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await advance(400, 100);
    expect(plane.to("/session/unlock")[0]?.body).toEqual({ code: "123456" });
    expect(hostApp()).not.toBeNull();
  });

  it("Sign out instead: the signed-out screen and onSignedOut", async () => {
    const rendered = renderEmbed({ onExpire: "lock" });
    await flush();
    await toZero();
    fireEvent.click(page().getByRole("button", { name: "Sign out instead" }));
    await flush();
    expect(rendered.plane.to("/session/end")).toHaveLength(1);
    expect(page().getByTestId("idle-signed-out").textContent).toContain(
      "You signed out. Sign in again to carry on.",
    );
    expect(rendered.signedOut).toBe(1);
    expect(hostApp()).toBeNull();
  });
});

describe("<IdleTimeout>: the language", () => {
  fakeTimers();

  it("shows the host's messages for its locale, a new locale prop switches it, and the host's own app keeps its lang", async () => {
    const rendered = renderEmbed(
      {},
      {
        locale: "fr",
        locales: ["en", "fr", "ar-XB"],
        messages: { fr: { "kit.idle.warningTitle": "Toujours là ?" } },
      },
    );
    await flush();
    await toWarning();
    expect(page().getByTestId("idle-warning").textContent).toContain(
      "Toujours là ?",
    );
    expect(root()!.lang).toBe("fr");
    // Awaited: the new language suspends while its chunk loads.
    await act(async () => {
      rendered.rerender({ locale: "ar-XB" });
    });
    await untilLang("ar-XB");
    expect(root()!.lang).toBe("ar-XB");
    expect(root()!.dir).toBe("rtl");
    // lang and dir go on the screens' root alone, never on the host's app.
    expect(hostApp()!.closest("[lang]")).toBeNull();
    expect(document.documentElement.getAttribute("dir")).toBeNull();
  });

  it("negative control: without a locale the screens are English", async () => {
    renderEmbed();
    await flush();
    await toWarning();
    expect(page().getByTestId("idle-warning").textContent).toContain(
      "Back office is checking that you are still there",
    );
    expect(root()!.lang).toBe("en");
  });
});

describe("<IdleTimeout>: useIdleTimeout() and the props", () => {
  fakeTimers();

  it("refused(): the host's API saw the session locked, and the page is covered at once", async () => {
    const { plane } = renderEmbed({ onExpire: "lock" });
    await flush();
    plane.server.state = "locked";
    act(() => handle!.refused("locked"));
    await flush();
    expect(handle?.covered).toBe(true);
    expect(hostApp()).toBeNull();
    expect(page().getByTestId("idle-lock")).toBeTruthy();
  });

  it("report(): a navigation the page cannot see counts as activity", async () => {
    const { plane } = renderEmbed({ activity: ["navigation"] });
    await flush();
    act(() => handle!.report("navigation"));
    await advance(25_000, 5_000);
    const kinds = plane
      .to("/session/activity")
      .flatMap((request) => request.body?.kinds as string[]);
    expect(kinds).toContain("navigation");
  });

  it("the latest callbacks and theme are used; idleText is filled in", async () => {
    const seen: string[] = [];
    const rendered = renderEmbed(
      { onExpire: "lock" },
      { idleText: { lockTitle: "{app} is paused" }, theme: "light" },
    );
    await flush();
    expect(root()?.dataset.theme).toBe("light");
    rendered.rerender({
      theme: "dark",
      onCoveredChange: (out) => seen.push(`new ${out}`),
    });
    await flush();
    expect(root()?.dataset.theme).toBe("dark");
    await toZero();
    expect(page().getByTestId("idle-lock").textContent).toContain(
      "Back office is paused",
    );
    expect(seen).toEqual(["new true"]);
  });

  it("a theme object sets its colours on the screens' root, compared by value across renders", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    undo.push(() => warn.mockRestore());
    const rendered = renderEmbed(
      { onExpire: "lock" },
      { theme: { mode: "light", light: { accent: "#eeeeee" } } },
    );
    await flush();
    expect(root()?.dataset.theme).toBe("light");
    expect(root()?.style.getPropertyValue("--accent")).toBe("#eeeeee");
    expect(
      document.documentElement.style.getPropertyValue("--accent"),
      "<html>'s accent",
    ).toBe("");
    await import("../../../lib/kit/browser/themeContrast");
    await flush();
    const warned = warn.mock.calls.length;
    expect(warned, "the pale accent's contrast warnings").toBeGreaterThan(0);
    expect(String(warn.mock.calls[0][0])).toStartWith(
      "IdleTimeout: theme.light: ",
    );
    // The same theme as a new object: no second round of warnings.
    rendered.rerender({
      theme: { mode: "light", light: { accent: "#eeeeee" } },
    });
    await flush();
    expect(warn.mock.calls.length).toBe(warned);
    rendered.rerender({
      theme: { mode: "dark", dark: { accent: "#2dd4bf" } },
    });
    await flush();
    expect(root()?.dataset.theme).toBe("dark");
    expect(root()?.style.getPropertyValue("--accent")).toBe("#2dd4bf");
  });

  it("resets the host's queryClient after signing out, and only then", async () => {
    let resets = 0;
    const queryClient = {
      resetQueries: () => {
        resets += 1;
        return Promise.resolve();
      },
    };
    const rendered = renderEmbed({ onExpire: "lock" }, { queryClient });
    await flush();
    await toZero();
    expect(resets, "covered is not a reset").toBe(0);
    fireEvent.click(page().getByRole("button", { name: "Sign out instead" }));
    await flush();
    expect(rendered.signedOut).toBe(1);
    expect(resets).toBe(1);
  });

  it("resets the latest queryClient when another person signed in meanwhile, not on the same person's unlock", async () => {
    let first = 0;
    let latest = 0;
    let changed = 0;
    const rendered = renderEmbed(
      { onExpire: "lock" },
      {
        queryClient: { resetQueries: async () => void (first += 1) },
        onIdentityChange: () => (changed += 1),
      },
    );
    await flush();
    rendered.rerender({
      queryClient: { resetQueries: async () => void (latest += 1) },
    });
    await toZero();
    type(page().getByLabelText(/Password/), "correct horse");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await advance(400, 100);
    expect(latest, "the same person's unlock").toBe(0);
    await toZero();
    rendered.plane.server.operatorId = "op-bob";
    type(page().getByLabelText(/Password/), "correct horse");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await advance(1_000, 100);
    expect(changed).toBe(1);
    expect(latest).toBe(1);
    expect(first, "the first render's client").toBe(0);
  });

  it("unmounting removes its root and leaves no handle", async () => {
    const { unmount } = renderEmbed({ onExpire: "lock" });
    await flush();
    await toZero();
    act(() => unmount());
    expect(root()).toBeNull();
  });

  it("outside an <IdleTimeout>, useIdleTimeout() is null", () => {
    render(<HostApp />);
    expect(handle).toBeNull();
    expect(page().getByTestId("covered").textContent).toBe("undefined");
  });
});

describe("<IdleTimeout>: the options checked", () => {
  fakeTimers();

  it("throws a TypeError for no apiBase, a bad fetch, a bad idleText, a container that is not an element, a bad theme or queryClient", () => {
    const quiet = console.error;
    console.error = () => {};
    undo.push(() => {
      console.error = quiet;
    });
    const cases: [Partial<IdleTimeoutProps>, RegExp][] = [
      [{ apiBase: " " }, /IdleTimeout needs apiBase/],
      [{ fetch: "no" as never }, /fetch must be a function/],
      [{ idleText: { lockTitle: "{who}" } }, /unknown placeholder \{who\}/],
      [{ container: {} as never }, /container must be an element/],
      [
        { theme: { light: { accent: "teal" } } },
        /^IdleTimeout: theme\.light\.accent must be a colour as "#rgb" or "#rrggbb"$/,
      ],
      [
        { queryClient: {} as never },
        /^IdleTimeout: queryClient must be a TanStack Query QueryClient$/,
      ],
    ];
    for (const [props, message] of cases) {
      expect(() =>
        render(
          <IdleTimeout
            apiBase={BASE}
            {...props}
          >
            <HostApp />
          </IdleTimeout>,
        ),
      ).toThrow(message);
      cleanup();
    }
    expect(root()).toBeNull();
  });
});
