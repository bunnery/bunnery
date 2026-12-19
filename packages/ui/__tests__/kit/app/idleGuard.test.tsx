/**
 * The kit's idle guard in the DOM (idle-timeout plan §9, PR-IT4): the popup
 * (countdown, focus, Escape, the polite announcements), the lock screen
 * (the page out of the document, the title and query hidden, input kept,
 * the fields' rules), another person, signing out, the first answer
 * gating the UI, and every handle closed on unmount under the
 * {@link HandleLedger}.
 */
import type { IdleGuardProps } from "../../../app/kit/idle/IdleGuard";
import type {
  IdleTracker,
  IdleTrackerOptions,
} from "../../../app/kit/idle/tracker";
import type { FakeIdleSetting } from "./idleServer";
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
import { createIdleTracker } from "../../../app/kit/idle/tracker";
import { HandleLedger, nativeSleep } from "../../harness/handleLedger";
import { act, cleanup, fireEvent, page, render, setupDom } from "./dom";
import { FakeIdleServer, settle } from "./idleServer";

setupDom();

/** Loaded after the DOM exists. */
const { IdleGuard } = await import("../../../app/kit/idle/IdleGuard");

const MINUTE = 60_000;

beforeAll(() => {
  render(<div />);
  cleanup();
});

/** Undoes what a test set up. */
const undo: (() => void)[] = [];
afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
});

/** How many times the page rendered, across the file. */
let pageRenders = 0;

/** A screen of a UI: data on show, a controlled and an uncontrolled field. */
function Screen() {
  pageRenders += 1;
  const [reason, setReason] = useState("");
  return (
    <div data-testid="screen">
      <p>203.0.113.7 is banned</p>
      <label>
        Reason
        <input
          data-testid="reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <input
        aria-label="Note"
        data-testid="note"
      />
      <span data-testid="echo">{reason}</span>
    </div>
  );
}

/** Renders the guard over a fake server with `setting`. */
function mount(
  setting: Partial<FakeIdleSetting> | null = {},
  options: IdleTrackerOptions = {},
  props: Partial<IdleGuardProps> = {},
): { server: FakeIdleServer; tracker: IdleTracker; unmount: () => void } {
  const server = new FakeIdleServer(setting);
  const tracker = createIdleTracker(server.calls4(), options);
  const { unmount } = render(
    <IdleGuard
      tracker={tracker}
      appName="Security"
      who="Ada Obi (ada@example.com)"
      {...props}
    >
      <Screen />
    </IdleGuard>,
  );
  return { server, tracker, unmount };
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

/**
 * To the popup (14 minutes on the default setting). Fine steps around the
 * moment the tracker asks: inside `act`, an answer is applied only after the
 * step, so a coarse step would put the deadline late by its length.
 */
async function toWarning(): Promise<void> {
  await advance(13 * MINUTE + 50_000, 30_000);
  await advance(10_000, 250);
}

/** To zero (15 minutes on the default setting). */
async function toZero(): Promise<void> {
  await toWarning();
  await advance(MINUTE, 250);
}

/** The popup element. */
function popup(): HTMLDialogElement {
  return page().getByTestId("idle-warning") as HTMLDialogElement;
}

/** Types `value` into `input`. */
function type(input: HTMLElement, value: string): void {
  fireEvent.change(input, { target: { value } });
}

describe("the idle guard: the first answer", () => {
  it("shows a loading screen and none of the UI until the server answered", async () => {
    const server = new FakeIdleServer();
    server.hold = (call) => call.name === "state";
    const tracker = createIdleTracker(server.calls4());
    const before = pageRenders;
    render(
      <IdleGuard
        tracker={tracker}
        appName="Security"
      >
        <Screen />
      </IdleGuard>,
    );
    await flush();
    expect(page().getByTestId("idle-checking").textContent).toContain(
      "Opening Security",
    );
    expect(pageRenders).toBe(before);
    server.release();
    await flush();
    expect(page().getByTestId("screen")).toBeTruthy();
    // It fades out as it was: the first answer does not retitle it
    // "Checking your session" on its way out (the e2e's screenshots caught
    // that mid-fade, and it read as a page stuck checking).
    const leaving = document.querySelector<HTMLElement>(
      ".idle-overlay[data-leaving] .idle-card-title",
    );
    expect(leaving?.textContent).toBe("Opening Security");
  });

  it("reloading a locked page shows the lock screen and renders nothing else", async () => {
    const server = new FakeIdleServer({ onExpire: "lock" });
    server.state = "locked";
    const tracker = createIdleTracker(server.calls4());
    const before = pageRenders;
    render(
      <IdleGuard
        tracker={tracker}
        appName="Security"
      >
        <Screen />
      </IdleGuard>,
    );
    await flush();
    expect(page().getByTestId("idle-lock")).toBeTruthy();
    expect(pageRenders).toBe(before);
    expect(document.body.textContent).not.toContain("203.0.113.7");
  });

  it("with no idle timeout, the UI shows and the popup never opens", async () => {
    mount(null);
    await flush();
    expect(page().getByTestId("screen")).toBeTruthy();
    expect(popup().open).toBe(false);
  });
});

/** Fake timers for each test of the calling `describe`, real again before the harness's own clean-up. */
function fakeTimers(): void {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    for (const step of undo.splice(0).reverse()) step();
    jest.useRealTimers();
  });
}

describe("the idle guard: the popup", () => {
  fakeTimers();
  it("counts down, starts on Stay signed in, keeps focus inside, and ignores Escape", async () => {
    mount();
    await flush();
    await toWarning();
    const dialog = popup();
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(page().getByTestId("idle-countdown").textContent).toBe("1:00");
    expect(dialog.textContent).toContain(
      "You will be signed out when the time is up, because there has been no activity.",
    );
    const stay = page().getByRole("button", { name: "Stay signed in" });
    const signOut = page().getByRole("button", { name: "Sign out now" });
    expect(document.activeElement).toBe(stay);
    // The opening sentence is the dialog's description, with the time left.
    const described = dialog
      .getAttribute("aria-describedby")!
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent)
      .join(" ");
    expect(described).toContain("1 minute left.");

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(dialog.open).toBe(true);
    fireEvent.keyDown(stay, { key: "Tab" });
    expect(document.activeElement).toBe(signOut);
    fireEvent.keyDown(signOut, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(stay);

    await advance(13_000);
    expect(page().getByTestId("idle-countdown").textContent).toBe("0:47");
  });

  it("announces the time politely at 30 and 10 seconds only, never every second", async () => {
    mount();
    await flush();
    await toWarning();
    const region = page().getByTestId("idle-announcement");
    expect(region.getAttribute("aria-live")).toBe("polite");
    const heard: string[] = [];
    for (let second = 0; second < 58; second++) {
      const text = region.textContent ?? "";
      if (text !== "" && heard.at(-1) !== text) heard.push(text);
      await advance(1_000);
    }
    expect(heard).toEqual(["30 seconds left.", "10 seconds left."]);
    // The clock itself is a timer, which screen readers do not read out.
    expect(page().getByTestId("idle-countdown").getAttribute("role")).toBe(
      "timer",
    );
  });

  it("with lock, says the screen will lock and the changes are kept", async () => {
    mount({ onExpire: "lock" });
    await flush();
    await toWarning();
    expect(popup().textContent).toContain(
      "This screen will lock when the time is up. Your unsaved changes are kept.",
    );
  });

  it("Stay signed in closes it and gives focus back to the page", async () => {
    const { server } = mount();
    await flush();
    const note = page().getByTestId("note");
    note.focus();
    await toWarning();
    expect(popup().open).toBe(true);
    fireEvent.click(page().getByRole("button", { name: "Stay signed in" }));
    await flush();
    expect(popup().open).toBe(false);
    expect(server.named("activity").map((call) => call.kinds)).toEqual([
      ["confirm"],
    ]);
    expect(document.activeElement).toBe(note);
  });

  it("says when the server cannot be reached", async () => {
    const { server } = mount();
    await flush();
    server.unreachable = true;
    await toWarning();
    expect(popup().open).toBe(true);
    expect(popup().textContent).toContain(
      "Could not reach the server. Trying again.",
    );
  });
});

describe("the idle guard: the lock screen", () => {
  fakeTimers();
  it("takes the page out of the document, hides the title and query, and puts it all back with the input", async () => {
    window.history.replaceState(null, "", "/kit/bans?ip=203.0.113.7#row-2");
    document.title = "Bans — Security";
    mount({ onExpire: "lock" }, {}, { hideQuery: true });
    await flush();
    type(page().getByTestId("reason"), "draft reason");
    type(page().getByTestId("note"), "draft note");
    expect(page().getByTestId("echo").textContent).toBe("draft reason");

    await toZero();
    const lock = page().getByTestId("idle-lock");
    expect(lock.tagName).toBe("MAIN");
    expect(lock.textContent).toContain("Security is locked");
    expect(lock.textContent).toContain(
      "Signed in as Ada Obi (ada@example.com)",
    );
    expect(document.body.textContent).not.toContain("203.0.113.7");
    expect(document.body.textContent).not.toContain("draft reason");
    expect(
      page().queryAllByTestId("screen"),
      "the page while locked",
    ).toHaveLength(0);
    expect(document.title).toBe("Security is locked");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/kit/bans");
    expect(document.activeElement).toBe(page().getByLabelText(/Password/));

    type(page().getByLabelText(/Password/), "correct horse");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await flush();
    await advance(1_000);
    expect((page().getByTestId("reason") as HTMLInputElement).value).toBe(
      "draft reason",
    );
    expect((page().getByTestId("note") as HTMLInputElement).value).toBe(
      "draft note",
    );
    expect(document.title).toBe("Bans — Security");
    expect(window.location.search).toBe("?ip=203.0.113.7");
    expect(window.location.hash).toBe("#row-2");
  });

  it("checks each field as the API does, says the tries left, and empties the fields after a wrong try", async () => {
    const { server } = mount({ onExpire: "lock", unlockWith: "password+totp" });
    await flush();
    await toZero();
    const password = page().getByLabelText(/Password/) as HTMLInputElement;
    const code = page().getByLabelText(
      /Authenticator code/,
    ) as HTMLInputElement;
    expect(password.type).toBe("password");
    expect(password.autocomplete).toBe("current-password");
    expect(code.getAttribute("inputmode")).toBe("numeric");
    expect(code.autocomplete).toBe("one-time-code");
    expect(password.placeholder).not.toBe("");
    expect(code.placeholder).toBe("123456");

    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await flush();
    expect(page().getByText("Enter your password.")).toBeTruthy();
    expect(
      page().getByText("Enter the code your authenticator app shows."),
    ).toBeTruthy();
    expect(password.getAttribute("aria-invalid")).toBe("true");
    expect(server.named("unlock")).toEqual([]);

    type(password, "nope");
    type(code, "12a");
    await flush();
    expect(
      page().getByText("The code is 6 to 8 digits, such as 123456."),
    ).toBeTruthy();
    // Eight digits are what the API accepts too.
    type(code, "12345678");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await flush();
    expect(server.named("unlock").map((call) => call.input)).toEqual([
      { password: "nope", code: "12345678" },
    ]);
    expect(page().getByTestId("idle-lock-failure").textContent).toBe(
      "That did not match. 4 tries left.",
    );
    expect(password.value).toBe("");
    expect(code.value).toBe("");
    expect(document.activeElement).toBe(password);
    // Not which of the two was wrong.
    expect(
      page().queryByText("Enter your password."),
      "the password's message",
    ).toBeNull();

    server.wrongTries = 3;
    type(password, "nope");
    type(code, "000000");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await flush();
    expect(page().getByTestId("idle-lock-failure").textContent).toBe(
      "That did not match. 1 try left: one more wrong try signs you out.",
    );
  });

  it("asks only for the code when the setting says so", async () => {
    mount({ onExpire: "lock", unlockWith: "totp" });
    await flush();
    await toZero();
    expect(
      page().queryByLabelText(/Password/),
      "the password field",
    ).toBeNull();
    expect(document.activeElement).toBe(
      page().getByLabelText(/Authenticator code/),
    );
  });

  it("another person signed in meanwhile: the kept page is thrown away and starts afresh", async () => {
    window.history.replaceState(null, "", "/kit/bans?ip=203.0.113.7");
    let changed = 0;
    const { server } = mount(
      { onExpire: "lock" },
      { onIdentityChange: () => changed++ },
      { hideQuery: true },
    );
    await flush();
    type(page().getByTestId("reason"), "Ada's draft");
    await toZero();
    server.operatorId = "op-bob";
    type(page().getByLabelText(/Password/), "correct horse");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await flush();
    await advance(1_000);
    expect(changed).toBe(1);
    expect((page().getByTestId("reason") as HTMLInputElement).value).toBe("");
    expect(window.location.search).toBe("");
  });

  it("is a section, not a second main, inside a host's page", async () => {
    mount({ onExpire: "lock" }, {}, { ownsPage: false });
    await flush();
    await toZero();
    expect(page().getByTestId("idle-lock").tagName).toBe("SECTION");
  });

  it("fades out over the page, then leaves; at once under reduced motion", async () => {
    const { tracker } = mount({ onExpire: "lock" });
    await flush();
    await toZero();
    await act(async () => {
      await tracker.unlock({ password: "correct horse" });
    });
    const overlay = page().getByTestId("idle-lock").parentElement!;
    expect(overlay.dataset.leaving).toBe("true");
    expect(page().getByTestId("screen")).toBeTruthy();
    await advance(200, 200);
    expect(
      page().queryAllByTestId("idle-lock"),
      "the lock after its fade",
    ).toHaveLength(0);

    cleanup();
    const real = window.matchMedia.bind(window);
    const reduced = spyOn(window, "matchMedia").mockImplementation(
      (query: string) => ({
        ...real(query),
        matches: query.includes("reduce"),
      }),
    );
    undo.push(() => reduced.mockRestore());
    const second = mount({ onExpire: "lock" });
    await flush();
    await toZero();
    await act(async () => {
      await second.tracker.unlock({ password: "correct horse" });
    });
    await advance(1, 1);
    expect(
      page().queryAllByTestId("idle-lock"),
      "the lock, reduced motion",
    ).toHaveLength(0);
  });
});

describe("the idle guard: signing out", () => {
  it("Sign out now: signing out, then signed out with Sign in again", async () => {
    let signedOut = 0;
    let signIn = 0;
    const server = new FakeIdleServer();
    server.hold = (call) => call.name === "end";
    const tracker = createIdleTracker(server.calls4(), {
      onSignedOut: () => signedOut++,
    });
    render(
      <IdleGuard
        tracker={tracker}
        appName="Security"
        signedOutMessage="You were signed out after 15 minutes without activity."
        onSignIn={() => signIn++}
      >
        <Screen />
      </IdleGuard>,
    );
    await flush();
    act(() => tracker.signOut());
    await flush();
    const screen = page().getByTestId("idle-signed-out");
    expect(screen.textContent).toContain("Signing you out…");
    expect(document.body.textContent).not.toContain("203.0.113.7");
    expect(document.title).toBe("Signed out");
    server.release();
    await flush();
    expect(signedOut).toBe(1);
    expect(page().getByTestId("idle-signed-out").textContent).toContain(
      "You were signed out after 15 minutes without activity.",
    );
    fireEvent.click(page().getByRole("button", { name: "Sign in again" }));
    expect(signIn).toBe(1);
  });
});

describe("an idle guard leaves nothing behind", () => {
  /** Installs a ledger for the test. */
  function ledger(): HandleLedger {
    const installed = new HandleLedger();
    installed.install();
    undo.push(() => {
      installed.disposeAll();
      installed.uninstall();
    });
    return installed;
  }

  /** Waits (real time) until `check` holds. */
  async function until(check: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !check(); i++) {
      await act(async () => {
        await nativeSleep(5);
      });
    }
    expect(check()).toBe(true);
  }

  /** Unmounts, then asserts every handle closed (the order measured for the jobs UI's ledger cases). */
  async function phaseB(installed: HandleLedger, unmount: () => void) {
    act(() => unmount());
    await nativeSleep(20);
    await nativeSleep(20);
    installed.assertNoneOpen();
  }

  /** The listener handles on the document the tracker opens. */
  const tracking = (installed: HandleLedger) =>
    installed.opened("listener", (handle) =>
      /^document (?:pointerdown|pointermove|keydown|visibilitychange)/.test(
        handle.detail,
      ),
    );

  it("tracking: its listeners and timer close on unmount", async () => {
    const installed = ledger();
    const { tracker, unmount } = mount({}, { channel: "leak-active" });
    await until(() => tracker.getSnapshot().phase === "active");
    expect(tracking(installed).filter((h) => h.open).length).toBeGreaterThan(0);
    expect(installed.opened("timeout", (h) => h.open).length).toBeGreaterThan(
      0,
    );
    await phaseB(installed, unmount);
  });

  it("in the popup: the ticking timer closes on unmount", async () => {
    const installed = ledger();
    const { tracker, unmount } = mount({
      timeoutMs: 1_200,
      warnBeforeMs: 1_100,
    });
    await until(() => tracker.getSnapshot().phase === "warning");
    expect(popup().open).toBe(true);
    await phaseB(installed, unmount);
  });

  it("locked: nothing open, and the title back", async () => {
    const installed = ledger();
    document.title = "Bans — Security";
    const { tracker, unmount } = mount({
      timeoutMs: 300,
      warnBeforeMs: 200,
      onExpire: "lock",
    });
    await until(() => tracker.getSnapshot().phase === "locked");
    expect(document.title).toBe("Security is locked");
    await phaseB(installed, unmount);
    expect(document.title).toBe("Bans — Security");
  });

  it("off: no listener of its own at all", async () => {
    const installed = ledger();
    const { tracker, unmount } = mount(null, { channel: "leak-off" });
    await until(() => tracker.getSnapshot().phase === "off");
    expect(tracking(installed)).toEqual([]);
    await phaseB(installed, unmount);
  });
});
