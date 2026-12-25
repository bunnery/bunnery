/**
 * `mountIdleTimeout` (`@bunnery/ui/idle/mount`, bunnery/bunnery#1219) in the
 * DOM, over a fake control plane's session routes: it asks `GET /session`
 * at once; the host's own element leaves the document until the first
 * answer, while locked and once signed out, and comes back where it was
 * with what was typed in it; the warning popup and "Stay signed in"; the
 * lock screen showing exactly the field the session's `unlockWith` names,
 * a wrong unlock with the tries left, a right one; signing out; the host's
 * `fetch`, `headers` and CSRF header on every call; `idleText` (and its
 * deprecation warning, and its refusal beside the same key in
 * `messages`); the language options and `setLocale`; the handle's
 * `refused`, `report` and `unmount`; an API without the routes; and the
 * option checks.
 */
import type {
  mountIdleTimeout as Declared,
  IdleMountOptions,
  IdleTimeout,
} from "../../../lib/idle/mount";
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
import { settle } from "../../kit/app/idleServer";
import {
  act,
  cleanup,
  fireEvent,
  page,
  render,
  setupDom,
  within,
} from "../../kit/app/dom";
import { FakeControlPlane } from "./controlPlane";

setupDom();

/** Loaded after the DOM exists: react-dom decides at evaluation whether one does. */
const { mountIdleTimeout } = await import("../../../app/idle/mount");

// The app's function is the one the published types declare.
const typed: typeof Declared = mountIdleTimeout;
void typed;

// `messages` takes the idle timeout's keys only: a misspelled one does not
// compile (the directive fails the type check if it ever does).
const typedKeys: IdleMountOptions["messages"] = {
  fr: {
    "kit.idle.warningTitle": "Toujours là ?",
    // @ts-expect-error: not one of the idle timeout's keys
    "kit.idle.warningTitel": "Toujours là ?",
  },
};
void typedKeys;

const MINUTE = 60_000;
const BASE = "/admin/v1/consoles/security/api";

beforeAll(() => {
  render(<div />);
  cleanup();
});

/** Undoes what a test set up. */
const undo: (() => void)[] = [];

/**
 * Fake timers for each test of the calling `describe`, real again before
 * the harness's own clean-up (as the kit's guard test does): the mount and
 * the host's page go first.
 */
function fakeTimers(): void {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    for (const step of undo.splice(0).reverse()) step();
    cleanup();
    document.body.replaceChildren();
    jest.useRealTimers();
  });
}

/** The host's page: a header, its app root with a field, a footer. */
function hostPage(): { app: HTMLElement; note: HTMLInputElement } {
  document.body.innerHTML = `
    <header id="host-header">Back office</header>
    <div id="host-app"><h1>Customers</h1><input id="note" aria-label="Note" placeholder="A note"></div>
    <footer id="host-footer">Footer</footer>`;
  return {
    app: document.getElementById("host-app")!,
    note: document.getElementById("note") as HTMLInputElement,
  };
}

/** What a test mounted. */
interface Mounted {
  /** The fake control plane. */
  plane: FakeControlPlane;
  /** The host's app root. */
  app: HTMLElement;
  /** Its field. */
  note: HTMLInputElement;
  /** The handle. */
  idle: IdleTimeout;
  /** `onCoveredChange`'s calls. */
  covered: boolean[];
  /** `onSignedOut`'s calls. */
  signedOut: number[];
}

/** Mounts over a fake control plane with `setting`, sending through its `fetch`. */
function mount(
  setting: Partial<FakeIdleSetting> | null = {},
  options: Partial<IdleMountOptions> = {},
): Mounted {
  const plane = new FakeControlPlane(BASE, setting);
  const { app, note } = hostPage();
  const covered: boolean[] = [];
  const signedOut: number[] = [];
  let idle!: IdleTimeout;
  act(() => {
    idle = mountIdleTimeout(app, {
      apiBase: BASE,
      appName: "Back office",
      who: "Ada Obi (ada@example.com)",
      fetch: plane.fetch,
      onCoveredChange: (now) => covered.push(now),
      onSignedOut: () => signedOut.push(Date.now()),
      ...options,
    });
  });
  undo.push(() => act(() => idle.unmount()));
  return { plane, app, note, idle, covered, signedOut };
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

describe("mountIdleTimeout: the first answer", () => {
  fakeTimers();
  it("asks GET /session at once, keeps the host's app out until it answers, then puts it back where it was", async () => {
    const { plane, app, covered } = mount();
    // Asked at mount: a session only locks if its page asked (#1219).
    expect(plane.requests[0]).toMatchObject({
      method: "GET",
      path: "/session",
    });
    expect(app.isConnected).toBe(false);
    expect(page().getByTestId("idle-checking").textContent).toContain(
      "Opening Back office",
    );
    await flush();
    expect(app.isConnected).toBe(true);
    // Between the host's header and footer, as before.
    expect(app.previousElementSibling?.id).toBe("host-header");
    expect(app.nextElementSibling?.id).toBe("host-footer");
    // Its own root at the end of the body, scoped by the mount stylesheet.
    expect(root()?.parentElement).toBe(document.body);
    expect(app.contains(root())).toBe(false);
    expect(covered).toEqual([true, false]);
  });

  it("an API without the session routes (404): the host's page shows and nothing is tracked", async () => {
    const plane = new FakeControlPlane("/elsewhere");
    const { app } = hostPage();
    let idle!: IdleTimeout;
    act(() => {
      idle = mountIdleTimeout(app, { apiBase: BASE, fetch: plane.fetch });
    });
    undo.push(() => act(() => idle.unmount()));
    await flush();
    expect(app.isConnected).toBe(true);
    expect(idle.covered()).toBe(false);
    await advance(20 * MINUTE, MINUTE);
    expect(app.isConnected).toBe(true);
    expect(page().queryByTestId("idle-warning")?.hasAttribute("open")).not.toBe(
      true,
    );
  });
});

describe("mountIdleTimeout: the warning", () => {
  fakeTimers();
  it("counts down, and Stay signed in confirms with the CSRF header and the host's headers", async () => {
    const { plane } = mount(
      {},
      { headers: () => ({ authorization: "Bearer t0k" }) },
    );
    await flush();
    await toWarning();
    const popup = page().getByTestId("idle-warning") as HTMLDialogElement;
    expect(popup.open).toBe(true);
    expect(popup.textContent).toContain(
      "Back office is checking that you are still there",
    );
    expect(page().getByTestId("idle-countdown").textContent).toMatch(
      /^[01]:\d\d$/,
    );
    fireEvent.click(page().getByRole("button", { name: "Stay signed in" }));
    await flush();
    const confirm = plane
      .to("/session/activity")
      .find((request) => (request.body?.kinds as string[]).includes("confirm"));
    expect(confirm?.headers["x-bun-security-csrf"]).toBe("1");
    expect(confirm?.headers.authorization).toBe("Bearer t0k");
    expect(confirm?.headers["content-type"]).toBe("application/json");
    expect(popup.open).toBe(false);
  });

  it("takes idleText, with {app} filled in", async () => {
    mount(
      { onExpire: "lock" },
      {
        idleText: {
          warningTitle: "Still working in {app}?",
          lockTitle: "{app} is paused",
          coveredTitle: "Paused",
        },
      },
    );
    await flush();
    await toWarning();
    expect(page().getByTestId("idle-warning").textContent).toContain(
      "Still working in Back office?",
    );
    await advance(MINUTE, 250);
    expect(page().getByTestId("idle-lock").textContent).toContain(
      "Back office is paused",
    );
    expect(document.title).toBe("Paused");
  });
});

describe("mountIdleTimeout: the language", () => {
  fakeTimers();
  it("shows the host's messages for its locale, the countdown's words included, with lang on the screens' root", async () => {
    mount(
      { onExpire: "lock" },
      {
        locale: "fr",
        messages: {
          fr: {
            "kit.idle.warningTitle": "Toujours là ?",
            "kit.idle.staySignedIn": "Rester connecté",
            "kit.idle.lockTitle": "{app} est verrouillé",
            "kit.idle.timeLeft": "Il reste {time}.",
          },
        },
      },
    );
    await flush();
    await toWarning();
    const popup = page().getByTestId("idle-warning");
    expect(popup.textContent).toContain("Toujours là ?");
    expect(
      within(popup).getByRole("button", { name: "Rester connecté" }),
    ).toBeTruthy();
    // A key the host left out falls back to English.
    expect(popup.textContent).toContain("Sign out now");
    expect(root()!.lang).toBe("fr");
    expect(root()!.dir).toBe("ltr");
    await advance(MINUTE, 250);
    expect(page().getByTestId("idle-lock").textContent).toContain(
      "Back office est verrouillé",
    );
  });

  it("setLocale() switches the language, a built-in test language included; a bad tag is a TypeError", async () => {
    const { idle } = mount({}, { locales: ["en", "ar-XB"] });
    await flush();
    await toWarning();
    expect(root()!.dir).toBe("ltr");
    await act(async () => {
      idle.setLocale("ar-XB");
    });
    await untilLang("ar-XB");
    expect(root()!.lang).toBe("ar-XB");
    expect(root()!.dir).toBe("rtl");
    // ar-XB is the English shown right to left, each message in a
    // right-to-left override.
    expect(page().getByTestId("idle-warning").textContent).toContain(
      "\u2068Back office\u2069\u202E is checking that you are still there\u202C",
    );
    await act(async () => {
      idle.setLocale("auto");
    });
    await untilLang("en");
    expect(root()!.dir).toBe("ltr");
    expect(() => idle.setLocale("not a tag")).toThrow(TypeError);
  });

  it("negative control: without the language options the screens stay English", async () => {
    mount({}, {});
    await flush();
    await toWarning();
    expect(page().getByTestId("idle-warning").textContent).toContain(
      "Back office is checking that you are still there",
    );
    expect(root()!.lang).toBe("en");
  });

  it("warns once that idleText is deprecated, naming the messages keys; refuses it beside the same key in messages", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    undo.push(() => warn.mockRestore());
    mount({}, { idleText: { warningTitle: "Still here?" } });
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      'mountIdleTimeout: idleText is deprecated and will be removed in 5.0: give the same sentences in messages, per language, under "kit.idle.warningTitle"',
    ]);
    const { app } = hostPage();
    expect(() =>
      mountIdleTimeout(app, {
        apiBase: BASE,
        idleText: { lockTitle: "{app} is paused" },
        messages: { de: { "kit.idle.lockTitle": "{app} ist gesperrt" } },
      }),
    ).toThrow(
      'mountIdleTimeout: idleText.lockTitle and messages["de"]["kit.idle.lockTitle"] are both set: keep one (idleText is deprecated; messages takes the sentence per language)',
    );
  });
});

describe("mountIdleTimeout: the lock screen", () => {
  fakeTimers();
  it("takes the host's app out, unlocks after a wrong password with the tries left, and puts it back with what was typed", async () => {
    const { plane, app, note, covered } = mount({ onExpire: "lock" });
    await flush();
    type(note, "half-typed note");
    await toZero();
    expect(app.isConnected).toBe(false);
    expect(covered).toEqual([true, false, true]);
    const lock = page().getByTestId("idle-lock");
    expect(lock.textContent).toContain("Back office is locked");
    expect(lock.textContent).toContain("Ada Obi (ada@example.com)");
    const password = page().getByLabelText(/Password/) as HTMLInputElement;
    expect(password.type).toBe("password");
    expect(password.autocomplete).toBe("current-password");
    expect(page().queryByLabelText(/Authenticator code/)).toBeNull();

    type(password, "wrong");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await flush();
    expect(page().getByTestId("idle-lock-failure").textContent).toBe(
      "That did not match. 4 tries left.",
    );
    expect(app.isConnected).toBe(false);
    const wrong = plane.to("/session/unlock")[0]!;
    expect(wrong.body).toEqual({ password: "wrong" });
    expect(wrong.headers["x-bun-security-csrf"]).toBe("1");

    type(page().getByLabelText(/Password/), "correct horse");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await advance(400, 100);
    expect(app.isConnected).toBe(true);
    expect(app.previousElementSibling?.id).toBe("host-header");
    expect((document.getElementById("note") as HTMLInputElement).value).toBe(
      "half-typed note",
    );
    expect(covered).toEqual([true, false, true, false]);
  });

  it("with brand: the logo above the title, and the brand's name when appName is unset", async () => {
    mount(
      { onExpire: "lock" },
      {
        appName: undefined,
        brand: { name: "Acme", logo: "/brand/logo.svg" },
      },
    );
    await flush();
    await toZero();
    const lock = page().getByTestId("idle-lock");
    expect(lock.textContent).toContain("Acme is locked");
    const logo = within(lock).getByTestId("brand-logo");
    expect(
      [...logo.querySelectorAll("img")].map((img) => [
        img.getAttribute("src"),
        img.getAttribute("alt"),
      ]),
    ).toEqual([["/brand/logo.svg", ""]]);
  });

  it("negative control: appName wins over the brand's name; no logo without one", async () => {
    mount({ onExpire: "lock" }, { brand: { name: "Acme" } });
    await flush();
    await toZero();
    const lock = page().getByTestId("idle-lock");
    expect(lock.textContent).toContain("Back office is locked");
    expect(within(lock).queryAllByTestId("brand-logo"), "logos").toHaveLength(
      0,
    );
  });

  it("an authenticator code alone, when the session's unlockWith is totp: a numeric one-time-code field and no password", async () => {
    const { plane } = mount({ onExpire: "lock", unlockWith: "totp" });
    await flush();
    await toZero();
    expect(page().queryByLabelText(/Password/)).toBeNull();
    const code = page().getByLabelText(
      /Authenticator code/,
    ) as HTMLInputElement;
    expect(code.inputMode).toBe("numeric");
    expect(code.autocomplete).toBe("one-time-code");
    expect(code.placeholder).toBe("123456");
    type(code, "123456");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    // The lock fades out (200 ms) before it leaves the document.
    await advance(400, 100);
    expect(plane.to("/session/unlock")[0]?.body).toEqual({ code: "123456" });
    expect(page().queryByTestId("idle-lock")).toBeNull();
  });

  it("both, when it is password+totp", async () => {
    mount({ onExpire: "lock", unlockWith: "password+totp" });
    await flush();
    await toZero();
    expect(page().getByLabelText(/Password/)).toBeTruthy();
    expect(page().getByLabelText(/Authenticator code/)).toBeTruthy();
  });

  it("Sign out instead ends the session: the signed-out screen, onSignedOut, and Sign in again", async () => {
    let signIn = 0;
    const { plane, app, signedOut } = mount(
      { onExpire: "lock" },
      { onSignIn: () => (signIn += 1) },
    );
    await flush();
    await toZero();
    fireEvent.click(page().getByRole("button", { name: "Sign out instead" }));
    await flush();
    expect(plane.to("/session/end")).toHaveLength(1);
    expect(plane.to("/session/end")[0]?.headers["x-bun-security-csrf"]).toBe(
      "1",
    );
    expect(page().getByTestId("idle-signed-out").textContent).toContain(
      "You signed out. Sign in again to carry on.",
    );
    expect(signedOut).toHaveLength(1);
    expect(app.isConnected).toBe(false);
    fireEvent.click(page().getByRole("button", { name: "Sign in again" }));
    expect(signIn).toBe(1);
  });
});

describe("mountIdleTimeout: signed out for inactivity", () => {
  fakeTimers();
  it("names the timeout the session answered with", async () => {
    const { app } = mount({ onExpire: "logout" });
    await flush();
    await toZero();
    await advance(400, 100);
    expect(app.isConnected).toBe(false);
    expect(page().getByTestId("idle-signed-out").textContent).toContain(
      "Back office signed you out after 15 minutes without activity.",
    );
  });

  it("takes idleText's sentences through messages word for word, {app} filled in the warning and the signed-out sentence", async () => {
    mount(
      { onExpire: "logout" },
      {
        messages: {
          en: {
            "kit.idle.warningTitle": "Still working in {app}?",
            "kit.idle.signedOut": "{app} closed after {duration}.",
          },
        },
      },
    );
    await flush();
    await toWarning();
    expect(page().getByTestId("idle-warning").textContent).toContain(
      "Still working in Back office?",
    );
    await toZero();
    await advance(400, 100);
    expect(page().getByTestId("idle-signed-out").textContent).toContain(
      "Back office closed after 15 minutes.",
    );
  });

  it("negative control: without messages, the English names the app in the warning and the signed-out sentence", async () => {
    mount({ onExpire: "logout" });
    await flush();
    await toWarning();
    const warning = page().getByTestId("idle-warning").textContent ?? "";
    expect(warning).toContain(
      "Back office is checking that you are still there",
    );
    expect(warning).not.toContain("Still working in");
    await toZero();
    await advance(400, 100);
    const signedOut = page().getByTestId("idle-signed-out").textContent ?? "";
    expect(signedOut).toContain(
      "Back office signed you out after 15 minutes without activity. Sign in again to carry on.",
    );
    expect(signedOut).not.toContain("closed after");
  });

  it("uses idleText.signedOut, {duration} filled in", async () => {
    mount({}, { idleText: { signedOut: "{app} closed after {duration}." } });
    await flush();
    await toZero();
    await advance(400, 100);
    expect(page().getByTestId("idle-signed-out").textContent).toContain(
      "Back office closed after 15 minutes.",
    );
  });
});

describe("mountIdleTimeout: the handle", () => {
  fakeTimers();
  it("refused(): the host's API saw the session locked, and the page is covered at once", async () => {
    const { plane, app, idle } = mount({ onExpire: "lock" });
    await flush();
    plane.server.state = "locked";
    act(() => idle.refused("locked"));
    await flush();
    expect(idle.covered()).toBe(true);
    expect(app.isConnected).toBe(false);
    expect(page().getByTestId("idle-lock")).toBeTruthy();
  });

  it("report(): a navigation the page cannot see counts as activity", async () => {
    const { plane, idle } = mount({ activity: ["navigation"] });
    await flush();
    act(() => idle.report("navigation"));
    await advance(25_000, 5_000);
    const kinds = plane
      .to("/session/activity")
      .flatMap((request) => request.body?.kinds as string[]);
    expect(kinds).toContain("navigation");
  });

  it("unmount(): the host's app back in place even while locked, the root gone, a second call harmless", async () => {
    const { app, idle } = mount({ onExpire: "lock" });
    await flush();
    await toZero();
    expect(app.isConnected).toBe(false);
    act(() => idle.unmount());
    expect(app.isConnected).toBe(true);
    expect(app.previousElementSibling?.id).toBe("host-header");
    expect(root()).toBeNull();
    act(() => idle.unmount());
  });

  it("setTheme() takes a theme object: its colours on the screens' root, a bad one refused", async () => {
    const { idle } = mount({ onExpire: "lock" });
    await flush();
    act(() => idle.setTheme({ mode: "dark", dark: { accent: "#2dd4bf" } }));
    expect(root()?.dataset.theme).toBe("dark");
    expect(root()?.style.getPropertyValue("--accent")).toBe("#2dd4bf");
    expect(() => idle.setTheme({ light: { accent: "red" } })).toThrow(
      new TypeError(
        'setTheme: theme.light.accent must be a colour as "#rgb" or "#rrggbb"',
      ),
    );
    expect(root()?.style.getPropertyValue("--accent")).toBe("#2dd4bf");
    act(() => idle.setTheme("light"));
    expect(root()?.style.getPropertyValue("--accent")).toBe("");
  });

  it("sends through the global fetch when the host passes none", async () => {
    const plane = new FakeControlPlane(BASE);
    const original = globalThis.fetch;
    globalThis.fetch = ((input: string, init: RequestInit) =>
      plane.fetch(String(input), init)) as typeof fetch;
    undo.push(() => {
      globalThis.fetch = original;
    });
    const { app } = hostPage();
    let idle!: IdleTimeout;
    act(() => {
      idle = mountIdleTimeout(app, {
        apiBase: `${BASE}/`,
        csrfHeader: "x-csrf",
      });
    });
    undo.push(() => act(() => idle.unmount()));
    await flush();
    await toWarning();
    fireEvent.click(page().getByRole("button", { name: "Stay signed in" }));
    await flush();
    // Every call went through the page's fetch (the tracker asks again on its way).
    expect(plane.requests[0]).toMatchObject({
      method: "GET",
      path: "/session",
    });
    expect(plane.to("/session/activity").at(-1)?.headers["x-csrf"]).toBe("1");
  });
});

describe("mountIdleTimeout: the options checked", () => {
  fakeTimers();
  it("throws a TypeError for a stage that is not an element, no apiBase, a bad fetch, a bad idleText, a container inside the stage, csrfHeader false or not a header name, or a bad brand", () => {
    const { app } = hostPage();
    const inside = app.querySelector("h1")!;
    const cases: [unknown, Partial<IdleMountOptions>, RegExp][] = [
      [{}, { apiBase: BASE }, /root element as its stage/],
      [app, { apiBase: " " }, /needs apiBase/],
      [
        app,
        { apiBase: BASE, fetch: "no" as never },
        /fetch must be a function/,
      ],
      [
        app,
        { apiBase: BASE, idleText: { lockTitle: "{who}" } },
        /unknown placeholder \{who\}/,
      ],
      [
        app,
        { apiBase: BASE, idleText: { nope: "x" } as never },
        /idleText\.nope is not an option/,
      ],
      [
        app,
        { apiBase: BASE, container: inside },
        /container must not be the stage or inside it/,
      ],
      [
        app,
        { apiBase: BASE, csrfHeader: false },
        /mountIdleTimeout: csrfHeader cannot be false: the security API checks a CSRF header on every change/,
      ],
      [
        app,
        { apiBase: BASE, csrfHeader: "x csrf" },
        /mountIdleTimeout: csrfHeader must be a header name/,
      ],
      [
        app,
        { apiBase: BASE, brand: { name: "" } },
        /mountIdleTimeout: brand\.name must be a non-empty string/,
      ],
      [
        app,
        {
          apiBase: BASE,
          brand: { name: "A", logo: "https://cdn.example/a.svg" },
        },
        /mountIdleTimeout: brand\.logo must be a path on this origin/,
      ],
      [
        app,
        { apiBase: BASE, theme: { dark: { accnt: "#000000" } } as never },
        /^mountIdleTimeout: theme\.dark\.accnt is not a colour token/,
      ],
    ];
    for (const [stage, options, message] of cases) {
      expect(() =>
        mountIdleTimeout(stage as HTMLElement, options as IdleMountOptions),
      ).toThrow(message);
      expect(() =>
        mountIdleTimeout(stage as HTMLElement, options as IdleMountOptions),
      ).toThrow(TypeError);
    }
    // Nothing was left behind by a refused mount.
    expect(root()).toBeNull();
    expect(app.isConnected).toBe(true);
  });
});
