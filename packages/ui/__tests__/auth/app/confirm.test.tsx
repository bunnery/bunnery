/**
 * "Confirm it's you" (`/confirm`) over a stand-in for better-auth and the
 * step-up handler: in place of an account page (`returnTo`) it confirms with
 * the password and the code and goes back there, or goes back without; as a
 * popup (no `returnTo`) it is the kit's step-up page, telling its opener.
 * Without a handler, for an account with no password, or signed out, it
 * offers to sign in again (signing out first when someone is signed in), or
 * in a popup tells the opener `ok: false` and says what to do.
 *
 * The negative controls: the mode and view decisions on their own, and the
 * same pages with the planted condition removed, which must change the page.
 */
import type { BootResult } from "../../../app/auth/boot";
import type { FakeApi, FakeHandler } from "./fakeApi";
import type { AuthUiConfig } from "../../../lib/auth/browser/config";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  confirmModeOf,
  confirmsFor,
  confirmViewOf,
} from "../../../app/auth/confirm";
import { STEP_UP_MESSAGE_TYPE } from "../../../app/kit/stepUp/message";
import { LOADED } from "../../harness/dom";
import { act, fireEvent, page, setupDom, visit, waitFor } from "./dom";
import { fakeApi, sessionOf } from "./fakeApi";
import { fixtureConfig, writeShell } from "./fixtures";

setupDom();

const { boot } = await import("../../../app/auth/boot");

/** The step-up handler's base path in these tests. */
const ENDPOINT = "/step-up";

/** Where the account page that sends people here is. */
const SECURITY = "/auth/account/security";

/** The in-place sentence for an account without a password. */
const NO_PASSWORD =
  "This account signs in without a password, so it can't be confirmed here. Sign in again to go on.";

let started: BootResult | null = null;
let left: string[] = [];
let realAssign: ((url: string | URL) => void) | null = null;
let posts: { message: unknown; targetOrigin: string }[] = [];

beforeEach(() => {
  left = [];
  posts = [];
  realAssign ??= window.location.assign.bind(window.location);
  Object.defineProperty(window.location, "assign", {
    configurable: true,
    value: mock((target: string | URL) => {
      left.push(String(target));
    }),
  });
});

afterEach(async () => {
  await act(async () => started?.root.unmount());
  started = null;
  Object.defineProperty(window.location, "assign", {
    configurable: true,
    value: realAssign,
  });
  Object.defineProperty(window, "opener", {
    configurable: true,
    value: null,
  });
});

/** Gives the page an opener that records what it is told. */
function withOpener(): void {
  Object.defineProperty(window, "opener", {
    configurable: true,
    value: {
      postMessage: (message: unknown, targetOrigin: string) => {
        posts.push({ message, targetOrigin });
      },
    },
  });
}

/** The password account, or only a GitHub one when `passwordless`. */
function accounts(passwordless = false) {
  return passwordless
    ? [{ id: "a2", providerId: "github", accountId: "gh-7" }]
    : [{ id: "a1", providerId: "credential", accountId: "user-1" }];
}

/** A signed-in person with two-factor on, as `GET /state` answers. */
const STATE = {
  user: { id: "user-1", email: "jane@example.com", name: "Jane Doe" },
  twoFactor: true,
  methods: ["totp"],
};

/** The routes of a signed-in password account and a working step-up handler. */
function happy(): Record<string, FakeHandler> {
  return {
    "GET /get-session": () => sessionOf("jane@example.com"),
    "GET /list-accounts": () => ({ body: accounts() }),
    "GET /step-up/state": () => ({ body: STATE }),
    "POST /step-up/password": () => ({
      body: { next: "totp", methods: ["totp"] },
    }),
    "POST /step-up/totp": () => ({ body: { ok: true } }),
    "POST /sign-out": () => ({ body: { success: true } }),
  };
}

/** Boots at `/confirm` with `query`, over `routes`, with the step-up handler unless `config` says otherwise. */
async function start(
  query: string,
  routes: Record<string, FakeHandler> = happy(),
  config: AuthUiConfig = fixtureConfig({ stepUp: { endpoint: ENDPOINT } }),
): Promise<FakeApi> {
  const api = fakeApi(routes);
  visit(`/auth/confirm${query}`);
  writeShell(config);
  await act(async () => {
    started = boot({ client: { fetch: api.fetch } });
  });
  await waitFor(() => {
    expect(page().getByTestId("confirm")).toBeTruthy();
  }, LOADED);
  return api;
}

/** In place of the security page. */
const INLINE = `?returnTo=${encodeURIComponent(SECURITY)}`;

/** Presses the button named `name`. */
async function press(name: string | RegExp) {
  await act(async () => {
    fireEvent.click(page().getByRole("button", { name }));
  });
}

/** Types into the field with placeholder `placeholder`. */
async function type(placeholder: string, value: string) {
  const input = await page().findByPlaceholderText(placeholder, {}, LOADED);
  await act(async () => {
    fireEvent.change(input, { target: { value } });
  });
}

/** Waits for the page's phase. */
async function phase(kind: string): Promise<void> {
  await waitFor(() => {
    expect(page().getByTestId("confirm").getAttribute("data-phase")).toBe(kind);
  }, LOADED);
}

/** Waits for the address to be `path`. */
async function at(path: string): Promise<void> {
  await waitFor(() => {
    expect(window.location.pathname).toBe(path);
  }, LOADED);
}

describe("in place of an account page", () => {
  it("confirms with the password and the code, then goes back there", async () => {
    const api = await start(INLINE);
    expect(page().getByRole("heading", { level: 1 }).textContent).toBe(
      "Confirm it's you",
    );
    expect(page().getByTestId("confirm").getAttribute("data-mode")).toBe(
      "inline",
    );
    await phase("password");
    expect(page().getByTestId("step-up-user").textContent).toBe(
      "Signed in as jane@example.com.",
    );
    await type("Your password", "correct horse battery");
    await press("Continue");
    await type("123456", "424242");
    await press("Confirm");
    await at(SECURITY);
    expect(api.bodies("POST /step-up/password")).toEqual([
      { password: "correct horse battery" },
    ]);
    expect(api.bodies("POST /step-up/totp")).toEqual([{ code: "424242" }]);
    expect(posts, "nothing told to a window").toEqual([]);
    expect(left, "no page load").toEqual([]);
  });

  it("while it checks the session, shows the step-up page's own loading shape", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = fakeApi({
      ...happy(),
      "GET /list-accounts": async () => {
        await held;
        return { body: accounts() };
      },
    });
    visit(`/auth/confirm${INLINE}`);
    writeShell(fixtureConfig({ stepUp: { endpoint: ENDPOINT } }));
    await act(async () => {
      started = boot({ client: { fetch: api.fetch } });
    });
    const status = await page().findByRole("status", {}, LOADED);
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.classList.contains("step-up-skeleton")).toBe(true);
    expect(status.textContent).toContain("Checking who is signed in");
    expect(
      page().queryAllByRole("textbox"),
      "fields while checking",
    ).toHaveLength(0);
    await act(async () => {
      release();
    });
    await phase("password");
  });

  it('"Go back" goes back without confirming', async () => {
    const api = await start(INLINE);
    await phase("password");
    await press("Go back");
    await at(SECURITY);
    expect(api.bodies("POST /step-up/password")).toEqual([]);
  });

  it("an account with no password: says so, and signs in again (signing out first)", async () => {
    const api = await start(INLINE, {
      ...happy(),
      "GET /list-accounts": () => ({ body: accounts(true) }),
    });
    expect(page().getByText(NO_PASSWORD)).toBeTruthy();
    expect(
      api.calls.some((call) => call.route === "GET /step-up/state"),
      "the step-up handler asked",
    ).toBe(false);
    await press("Sign in again");
    await at("/auth/sign-in");
    expect(new URLSearchParams(window.location.search).get("returnTo")).toBe(
      SECURITY,
    );
    expect(api.bodies("POST /sign-out")).toHaveLength(1);
  });

  it("without a step-up handler: signs in again, and offers the way back", async () => {
    const api = await start(INLINE, happy(), fixtureConfig());
    expect(page().getByText("To go on, sign in again.")).toBeTruthy();
    expect(
      page().getByRole("link", { name: "Go back" }).getAttribute("href"),
    ).toBe(SECURITY);
    expect(
      api.calls.some((call) => call.route === "GET /list-accounts"),
      "accounts read without a handler",
    ).toBe(false);
    await press("Sign in again");
    await at("/auth/sign-in");
    expect(api.bodies("POST /sign-out")).toHaveLength(1);
  });

  it("nobody signed in: signs in, with nothing to sign out", async () => {
    const api = await start(INLINE, {
      ...happy(),
      "GET /get-session": () => ({ body: null }),
    });
    expect(page().getByText("To go on, sign in again.")).toBeTruthy();
    await press("Sign in again");
    await at("/auth/sign-in");
    expect(api.bodies("POST /sign-out")).toHaveLength(0);
  });

  it("signed out elsewhere meanwhile: the handler's 401 leads to signing in again", async () => {
    await start(INLINE, {
      ...happy(),
      "GET /step-up/state": () => ({
        status: 401,
        body: { code: "UNAUTHORIZED" },
      }),
    });
    await phase("sign-in-again");
    expect(page().getByText("To go on, sign in again.")).toBeTruthy();
  });
});

describe("as a popup another window opened", () => {
  it("confirms, tells the opener at this origin, and closes", async () => {
    withOpener();
    const close = mock(() => {});
    const realClose = window.close.bind(window);
    Object.defineProperty(window, "close", {
      configurable: true,
      value: close,
    });
    try {
      await start("");
      expect(page().getByTestId("confirm").getAttribute("data-mode")).toBe(
        "popup",
      );
      await phase("password");
      expect(page().getByRole("button", { name: "Cancel" })).toBeTruthy();
      await type("Your password", "correct horse battery");
      await press("Continue");
      await type("123456", "424242");
      await press("Confirm");
      await phase("done");
      expect(posts).toEqual([
        {
          message: { type: STEP_UP_MESSAGE_TYPE, ok: true },
          targetOrigin: window.location.origin,
        },
      ]);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "close", {
        configurable: true,
        value: realClose,
      });
    }
  });

  it("a returnTo it refuses (another site) is a popup too, and never followed", async () => {
    await start(
      `?returnTo=${encodeURIComponent("https://elsewhere.example/x")}`,
    );
    expect(page().getByTestId("confirm").getAttribute("data-mode")).toBe(
      "popup",
    );
    await phase("password");
    expect(page().queryByRole("button", { name: "Go back" })).toBeNull();
    expect(left).toEqual([]);
  });

  it("an account with no password: tells the opener ok: false, once, and says what to do", async () => {
    withOpener();
    await start("", {
      ...happy(),
      "GET /list-accounts": () => ({ body: accounts(true) }),
    });
    expect(
      page().getByText(
        "This account signs in without a password, so it can't be confirmed here. Close this window and sign in again in the main window.",
      ),
    ).toBeTruthy();
    expect(page().getByRole("button", { name: "Close window" })).toBeTruthy();
    expect(posts).toEqual([
      {
        message: { type: STEP_UP_MESSAGE_TYPE, ok: false },
        targetOrigin: window.location.origin,
      },
    ]);
  });
});

describe("the decisions, on their own", () => {
  const withHandler = fixtureConfig({ stepUp: { endpoint: ENDPOINT } });

  it("a kept returnTo is in place; none is a popup", () => {
    expect(confirmModeOf(SECURITY)).toBe("inline");
    expect(confirmModeOf(null)).toBe("popup");
  });

  it("the view follows the handler, the session and the password", () => {
    const view = (
      config: AuthUiConfig,
      signedIn: boolean | null,
      password: boolean | null,
      done = true,
    ) => confirmViewOf(config, { signedIn, password }, done);
    expect(view(withHandler, true, true, false)).toBe("checking");
    expect(view(withHandler, true, true)).toBe("stepUp");
    expect(view(withHandler, null, null)).toBe("stepUp");
    expect(view(withHandler, true, false)).toBe("noPassword");
    expect(view(withHandler, false, null)).toBe("signInAgain");
    expect(view(fixtureConfig(), true, true)).toBe("signInAgain");
    expect(view(fixtureConfig({ stepUp: null }), true, true)).toBe(
      "signInAgain",
    );
  });

  it("only a session too old goes to confirm, and only with a handler", () => {
    expect(confirmsFor(withHandler, "SESSION_NOT_FRESH")).toBe(true);
    expect(confirmsFor(withHandler, "SESSION_EXPIRED")).toBe(false);
    expect(confirmsFor(fixtureConfig(), "SESSION_NOT_FRESH")).toBe(false);
  });
});

describe("negative controls: the planted condition is what changes the page", () => {
  it("with a password account, the same in-place page asks for the password", async () => {
    await start(INLINE);
    await phase("password");
    expect(page().queryByText(NO_PASSWORD)).toBeNull();
  });

  it("a popup with a password account tells the opener nothing until confirmed", async () => {
    withOpener();
    await start("");
    await phase("password");
    expect(posts).toEqual([]);
  });
});
