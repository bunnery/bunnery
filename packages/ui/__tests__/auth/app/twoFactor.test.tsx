/**
 * The two-factor pages over a stand-in for better-auth: the prompt after a
 * password (the authenticator's code sent as soon as it is whole, a wrong
 * code in words, a backup code, a code sent by e-mail or text, "Trust this
 * device" only when the app allows it, the ways better-auth named, an
 * expired step), the sign-in page's hand-off to it, and the authenticator
 * setup (signed out, password first, the QR code and its key, the first
 * code, the backup codes shown once with the leave guarded, turning it off,
 * new codes).
 */
import type { BootResult } from "../../../app/auth/boot";
import type { FakeApi, FakeHandler } from "./fakeApi";
import type { AuthUiConfig } from "../../../lib/auth/browser/config";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { act, fireEvent, page, setupDom, visit, waitFor } from "./dom";
import { fakeApi, sessionOf } from "./fakeApi";
import { fixtureConfig, fixtureDescription, writeShell } from "./fixtures";

setupDom();

const { boot } = await import("../../../app/auth/boot");

let started: BootResult | null = null;
let left: string[] = [];
let realAssign: ((url: string | URL) => void) | null = null;

beforeEach(() => {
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
  await act(async () => started?.root.unmount());
  started = null;
  Object.defineProperty(window.location, "assign", {
    configurable: true,
    value: realAssign,
  });
});

/** The configuration with two-factor on (`otp` and backup codes as given). */
function twoFactorConfig(
  twoFactor: Partial<AuthUiConfig["description"]["twoFactor"]> = {},
  overrides: Partial<AuthUiConfig> = {},
): AuthUiConfig {
  return fixtureConfig({
    description: fixtureDescription({
      twoFactor: {
        enabled: true,
        otp: false,
        backupCodes: true,
        issuer: null,
        ...twoFactor,
      },
    }),
    ...overrides,
  });
}

/** Boots at `path` over `config`, with better-auth answering `routes`. */
async function start(
  path: string,
  routes: Record<string, FakeHandler> = {},
  config: AuthUiConfig = twoFactorConfig(),
): Promise<FakeApi> {
  const api = fakeApi({
    "GET /get-session": () => ({ body: null }),
    ...routes,
  });
  visit(path);
  writeShell(config);
  await act(async () => {
    started = boot({ client: { fetch: api.fetch } });
  });
  return api;
}

/** The field labelled `label`, whether or not its label carries the required mark. */
function field(label: string): HTMLElement {
  const escaped = label.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return page().getByLabelText(new RegExp(`^${escaped}\\s*\\*?$`));
}

/** Types `value` into the field labelled `label`. */
async function type(label: string, value: string) {
  await act(async () => {
    fireEvent.change(field(label), { target: { value } });
  });
}

/** Presses the button named `name`. */
async function press(name: string | RegExp) {
  await act(async () => {
    fireEvent.click(page().getByRole("button", { name }));
  });
}

/** The form-level problem's text. */
function alertText(): string {
  return page()
    .getAllByRole("alert")
    .map((alert) => alert.textContent ?? "")
    .join(" ")
    .trim();
}

/** An answer better-auth gives a verified second step. */
const VERIFIED = () => ({
  body: { token: "token-not-a-real-secret", user: { id: "user-1" } },
});

describe("the two-factor prompt", () => {
  it("sends the authenticator's code once it is whole, then goes on", async () => {
    const api = await start("/auth/two-factor?returnTo=%2Freports", {
      "POST /two-factor/verify-totp": VERIFIED,
    });
    expect(
      page().getByText("Enter the 6-digit code from your authenticator app."),
    ).toBeTruthy();
    await type("Code", "123456");
    await waitFor(() => expect(left).toEqual(["/reports"]));
    expect(api.bodies("POST /two-factor/verify-totp")).toEqual([
      { code: "123456" },
    ]);
  });

  it("says a wrong code in words and clears it", async () => {
    await start("/auth/two-factor", {
      "POST /two-factor/verify-totp": () => ({
        status: 401,
        body: { code: "INVALID_CODE", message: "Invalid code" },
      }),
    });
    await type("Code", "000000");
    await waitFor(() =>
      expect(alertText()).toBe(
        "That code isn't right. Check it and try again.",
      ),
    );
    expect((field("Code") as HTMLInputElement).value).toBe("");
    expect(left).toEqual([]);
  });

  it("checks a short code before sending it", async () => {
    const api = await start("/auth/two-factor");
    await type("Code", "123");
    await press("Confirm");
    expect(page().getByText("Enter the 6 digits.")).toBeTruthy();
    expect(api.bodies("POST /two-factor/verify-totp")).toHaveLength(0);
  });

  it("takes a backup code instead", async () => {
    const api = await start("/auth/two-factor", {
      "POST /two-factor/verify-backup-code": VERIFIED,
    });
    await press("Use a backup code");
    expect(field("Backup code").getAttribute("placeholder")).toBe(
      "abcde-12345",
    );
    await press("Confirm");
    expect(page().getByText("Enter a backup code.")).toBeTruthy();
    await type("Backup code", "  abcde-12345 ");
    await press("Confirm");
    await waitFor(() => expect(left).toEqual(["/"]));
    expect(api.bodies("POST /two-factor/verify-backup-code")).toEqual([
      { code: "abcde-12345" },
    ]);
  });

  it("sends a code by e-mail or text first, when the app has them", async () => {
    const api = await start(
      "/auth/two-factor?methods=otp",
      {
        "POST /two-factor/send-otp": () => ({ body: { status: true } }),
        "POST /two-factor/verify-otp": VERIFIED,
      },
      twoFactorConfig({ otp: true }),
    );
    expect(
      page().getByText(
        "We'll send a 6-digit code to the e-mail address or phone on your account.",
      ),
    ).toBeTruthy();
    // better-auth named only `otp`: no authenticator to switch to.
    expect(
      page().queryByRole("button", { name: "Use your authenticator app" }),
    ).toBeNull();
    await press("Send code");
    await waitFor(() =>
      expect(
        page().getByText("Enter the 6-digit code we sent you."),
      ).toBeTruthy(),
    );
    await type("Code", "654321");
    await waitFor(() => expect(left).toEqual(["/"]));
    expect(api.bodies("POST /two-factor/send-otp")).toEqual([{}]);
    expect(api.bodies("POST /two-factor/verify-otp")).toEqual([
      { code: "654321" },
    ]);
  });

  it("hides the sent code when the app does not send them, whatever is named", async () => {
    await start("/auth/two-factor?methods=totp,otp");
    expect(
      page().queryByRole("button", { name: "Send a code by e-mail or text" }),
    ).toBeNull();
    expect(
      page().getByRole("button", { name: "Use a backup code" }),
    ).toBeTruthy();
  });

  it('offers "Trust this device" only when the app allows it, and sends it', async () => {
    await start("/auth/two-factor");
    expect(page().queryByLabelText("Trust this device")).toBeNull();
    await act(async () => started?.root.unmount());

    const api = await start(
      "/auth/two-factor",
      { "POST /two-factor/verify-totp": VERIFIED },
      twoFactorConfig({}, { twoFactor: { trustDevice: true } }),
    );
    await act(async () => {
      fireEvent.click(page().getByLabelText("Trust this device"));
    });
    await type("Code", "123456");
    await waitFor(() => expect(left).toEqual(["/"]));
    expect(api.bodies("POST /two-factor/verify-totp")).toEqual([
      { code: "123456", trustDevice: true },
    ]);
  });

  it("offers to sign in again once the step has expired", async () => {
    await start("/auth/two-factor?returnTo=%2Freports", {
      "POST /two-factor/verify-totp": () => ({
        status: 401,
        body: { code: "INVALID_TWO_FACTOR_COOKIE", message: "Invalid" },
      }),
    });
    await type("Code", "123456");
    await waitFor(() =>
      expect(alertText()).toContain("This step took too long. Sign in again."),
    );
    expect(
      page().getByRole("link", { name: "Sign in again" }).getAttribute("href"),
    ).toBe("/auth/sign-in?returnTo=%2Freports");
  });

  it("is not a page when the app has no two-factor sign-in", async () => {
    await start("/auth/two-factor", {}, fixtureConfig());
    expect(
      page().getByRole("heading", { level: 1, name: "Page not found" }),
    ).toBeTruthy();
  });
});

describe("the sign-in page's hand-off", () => {
  it("goes to the prompt with the ways better-auth named, keeping the return address", async () => {
    await start(
      "/auth/sign-in?returnTo=%2Freports",
      {
        "POST /sign-in/email": () => ({
          body: { twoFactorRedirect: true, twoFactorMethods: ["otp"] },
        }),
        "POST /two-factor/send-otp": () => ({ body: { status: true } }),
      },
      twoFactorConfig({ otp: true }),
    );
    await type("E-mail", "jane@example.com");
    await type("Password", "a-long-enough-password");
    await press("Sign in");
    await waitFor(() =>
      expect(
        page().getByRole("heading", { level: 1, name: "Confirm it's you" }),
      ).toBeTruthy(),
    );
    expect(location.pathname + location.search).toBe(
      "/auth/two-factor?methods=otp&returnTo=%2Freports",
    );
    expect(page().getByRole("button", { name: "Send code" })).toBeTruthy();
  });
});

describe("the authenticator setup", () => {
  /** better-auth's answer to `/two-factor/enable`. */
  const ENABLED = () => ({
    body: {
      method: "totp",
      totpURI:
        "otpauth://totp/Example%20App:jane%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example%20App",
      backupCodes: ["aaaaa-11111", "bbbbb-22222", "ccccc-33333"],
    },
  });

  it("asks a visitor who is not signed in to sign in, and comes back", async () => {
    await start("/auth/account/two-factor");
    await waitFor(() =>
      expect(
        page().getByText("Sign in to set up two-factor sign-in."),
      ).toBeTruthy(),
    );
    expect(
      page().getByRole("link", { name: "Sign in" }).getAttribute("href"),
    ).toBe("/auth/sign-in?returnTo=%2Fauth%2Faccount%2Ftwo-factor");
  });

  it("sets up an authenticator: password, QR code and key, first code, backup codes once", async () => {
    const api = await start("/auth/account/two-factor", {
      "GET /get-session": () =>
        sessionOf("jane@example.com", { twoFactorEnabled: false }),
      "POST /two-factor/enable": ENABLED,
      "POST /two-factor/verify-totp": VERIFIED,
    });
    await waitFor(() =>
      expect(
        page().getByRole("button", { name: "Set up an authenticator app" }),
      ).toBeTruthy(),
    );
    await press("Set up an authenticator app");
    await press("Continue");
    expect(page().getByText("Enter your password.")).toBeTruthy();
    expect(api.bodies("POST /two-factor/enable")).toHaveLength(0);
    await type("Your password", "a-long-enough-password");
    await press("Continue");
    await waitFor(() =>
      expect(
        page().getByRole("img", { name: "QR code for your authenticator app" }),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /two-factor/enable")).toEqual([
      { password: "a-long-enough-password" },
    ]);
    const qr = page().getByRole("img", {
      name: "QR code for your authenticator app",
    });
    expect(qr.querySelector("path")?.getAttribute("d")).toStartWith("M4 4h7");
    expect(page().getByText("JBSW Y3DP EHPK 3PXP")).toBeTruthy();

    await type("The 6-digit code the app shows", "123456");
    await waitFor(() =>
      expect(
        page().getByRole("heading", {
          level: 1,
          name: "Save your backup codes",
        }),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /two-factor/verify-totp")).toEqual([
      { code: "123456" },
    ]);
    const list = page().getByRole("list", { name: "Backup codes" });
    expect(list.textContent).toBe("aaaaa-11111bbbbb-22222ccccc-33333");

    // Leaving before saying they were saved asks first.
    const leaving = new Event("beforeunload", { cancelable: true });
    dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    const done = page().getByRole("button", { name: "Done" });
    expect(done.hasAttribute("disabled")).toBe(true);
    await act(async () => {
      fireEvent.click(page().getByLabelText("I've saved these codes"));
    });
    const after = new Event("beforeunload", { cancelable: true });
    dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
    await press("Done");
    expect(left).toEqual(["/"]);
  });

  it("says a wrong password in words and stays", async () => {
    await start("/auth/account/two-factor", {
      "GET /get-session": () =>
        sessionOf("jane@example.com", { twoFactorEnabled: false }),
      "POST /two-factor/enable": () => ({
        status: 400,
        body: { code: "INVALID_PASSWORD", message: "Invalid password" },
      }),
    });
    await waitFor(() =>
      expect(
        page().getByRole("button", { name: "Set up an authenticator app" }),
      ).toBeTruthy(),
    );
    await press("Set up an authenticator app");
    await type("Your password", "not-the-password");
    await press("Continue");
    await waitFor(() =>
      expect(alertText()).toBe("That password isn't right. Try again."),
    );
  });

  it("turns two-factor sign-in off with the password", async () => {
    const api = await start("/auth/account/two-factor", {
      "GET /get-session": () =>
        sessionOf("jane@example.com", { twoFactorEnabled: true }),
      "POST /two-factor/disable": () => ({ body: { status: true } }),
    });
    await waitFor(() =>
      expect(
        page().getByRole("button", { name: "Turn off two-factor sign-in" }),
      ).toBeTruthy(),
    );
    await press("Turn off two-factor sign-in");
    await type("Your password", "a-long-enough-password");
    await press("Continue");
    await waitFor(() =>
      expect(page().getByText("Two-factor sign-in is off.")).toBeTruthy(),
    );
    expect(api.bodies("POST /two-factor/disable")).toEqual([
      { password: "a-long-enough-password" },
    ]);
    expect(
      page().getByRole("button", { name: "Set up an authenticator app" }),
    ).toBeTruthy();
  });

  it("makes new backup codes and shows them once", async () => {
    await start("/auth/account/two-factor", {
      "GET /get-session": () =>
        sessionOf("jane@example.com", { twoFactorEnabled: true }),
      "POST /two-factor/generate-backup-codes": () => ({
        body: { status: true, backupCodes: ["ddddd-44444"] },
      }),
    });
    await waitFor(() =>
      expect(
        page().getByRole("button", { name: "Make new backup codes" }),
      ).toBeTruthy(),
    );
    await press("Make new backup codes");
    await type("Your password", "a-long-enough-password");
    await press("Continue");
    await waitFor(() =>
      expect(
        page().getByRole("list", { name: "Backup codes" }).textContent,
      ).toBe("ddddd-44444"),
    );
  });
});
