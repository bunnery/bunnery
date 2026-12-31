/**
 * The core password pages over a stand-in for better-auth: sign in (checks
 * before sending, the answer's problem in words, a limit's countdown, a
 * signed-in visitor, the return address kept and checked), sign up (the
 * server's own field rules, its named fields, the inbox page), forgot and
 * reset password, the confirmation link's landing, sign-out and the
 * problem page.
 */
import type { BootResult } from "../../../app/auth/boot";
import type { FakeApi, FakeHandler } from "./fakeApi";
import type { AuthUiConfig } from "../../../lib/auth/browser/config";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { act, fireEvent, page, setupDom, visit, waitFor } from "./dom";
import { fakeApi, sessionOf } from "./fakeApi";
import {
  appField,
  fixtureConfig,
  fixtureDescription,
  fixtureI18n,
  writeShell,
} from "./fixtures";

setupDom();

const { boot } = await import("../../../app/auth/boot");

let started: BootResult | null = null;
let left: string[] = [];
let realAssign: ((url: string | URL) => void) | null = null;

beforeEach(() => {
  left = [];
  realAssign ??= window.location.assign.bind(window.location);
  // Leaving the pages is a full page load: recorded, not followed.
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

/** Boots at `path` over `config`, with better-auth answering `routes`. */
async function start(
  path: string,
  routes: Record<string, FakeHandler> = {},
  config: AuthUiConfig = fixtureConfig(),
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
function type(label: string, value: string) {
  fireEvent.change(field(label), { target: { value } });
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

describe("sign in", () => {
  it("says what each field needs before sending, and focuses the first wrong one", async () => {
    const api = await start("/auth/sign-in");
    await press("Sign in");
    expect(page().getByText("Enter your e-mail address.")).toBeTruthy();
    expect(page().getByText("Enter your password.")).toBeTruthy();
    expect(document.activeElement?.getAttribute("name")).toBe("identifier");
    type("E-mail", "not-an-address");
    type("Password", "secret-password");
    await press("Sign in");
    expect(
      page().getByText("Enter an e-mail address like you@example.com."),
    ).toBeTruthy();
    expect(api.bodies("POST /sign-in/email")).toHaveLength(0);
  });

  it("signs in and goes to afterSignIn, sending the confirmation link's way back", async () => {
    const api = await start("/auth/sign-in", {
      "POST /sign-in/email": () => ({ body: { redirect: false, token: "t" } }),
    });
    type("E-mail", " jane@example.com ");
    type("Password", "secret-password");
    await press("Sign in");
    await waitFor(() => expect(left).toEqual(["/"]));
    expect(api.bodies("POST /sign-in/email")).toEqual([
      {
        email: "jane@example.com",
        password: "secret-password",
        rememberMe: true,
        callbackURL: "http://localhost/auth/verify-email",
      },
    ]);
  });

  it("goes back to a return address on this origin, and carries it to the other pages", async () => {
    const api = await start("/auth/sign-in?returnTo=%2Fsettings%3Ftab%3D2", {
      "POST /sign-in/email": () => ({ body: { redirect: false, token: "t" } }),
    });
    expect(
      page()
        .getByRole("link", { name: "Forgot password?" })
        .getAttribute("href"),
    ).toBe("/auth/forgot-password?returnTo=%2Fsettings%3Ftab%3D2");
    expect(
      page().getByRole("link", { name: "Create one" }).getAttribute("href"),
    ).toBe("/auth/sign-up?returnTo=%2Fsettings%3Ftab%3D2");
    type("E-mail", "jane@example.com");
    type("Password", "secret-password");
    await press("Sign in");
    await waitFor(() => expect(left).toEqual(["/settings?tab=2"]));
    expect(api.bodies("POST /sign-in/email")[0]).toMatchObject({
      callbackURL:
        "http://localhost/auth/verify-email?returnTo=%2Fsettings%3Ftab%3D2",
    });
  });

  it("refuses a return address on another origin, and lands on afterSignIn", async () => {
    await start(
      "/auth/sign-in?returnTo=https%3A%2F%2Fother.example%2Fsteal",
      {
        "POST /sign-in/email": () => ({
          body: { redirect: false, token: "t" },
        }),
      },
      fixtureConfig({ afterSignIn: "/app" }),
    );
    expect(
      page()
        .getByRole("link", { name: "Forgot password?" })
        .getAttribute("href"),
    ).toBe("/auth/forgot-password");
    type("E-mail", "jane@example.com");
    type("Password", "secret-password");
    await press("Sign in");
    await waitFor(() => expect(left).toEqual(["/app"]));
  });

  it("says a wrong password in words, in a live region, and keeps what was typed", async () => {
    await start("/auth/sign-in", {
      "POST /sign-in/email": () => ({
        status: 401,
        body: {
          code: "INVALID_EMAIL_OR_PASSWORD",
          message: "Invalid email or password",
        },
      }),
    });
    type("E-mail", "jane@example.com");
    type("Password", "wrong-password");
    await press("Sign in");
    await waitFor(() =>
      expect(alertText()).toBe(
        "That e-mail and password don't match. Try again or reset your password.",
      ),
    );
    expect((field("E-mail") as HTMLInputElement).value).toBe(
      "jane@example.com",
    );
    expect(left).toEqual([]);
  });

  it("counts a limit's wait down on the button, which stays off until it ends", async () => {
    await start("/auth/sign-in", {
      "POST /sign-in/email": () => ({
        status: 429,
        body: { message: "Too many requests" },
        headers: { "x-retry-after": "30" },
      }),
    });
    type("E-mail", "jane@example.com");
    type("Password", "secret-password");
    await press("Sign in");
    const button = await waitFor(() =>
      page().getByRole("button", { name: "Wait 30 seconds" }),
    );
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(alertText()).toBe("Too many attempts. Try again in 30 seconds.");
  });

  it("offers a new confirmation link to an address not confirmed yet, then the inbox page", async () => {
    const api = await start("/auth/sign-in", {
      "POST /sign-in/email": () => ({
        status: 403,
        body: { code: "EMAIL_NOT_VERIFIED", message: "Email not verified" },
      }),
      "POST /send-verification-email": () => ({ body: { status: true } }),
    });
    type("E-mail", "jane@example.com");
    type("Password", "secret-password");
    await press("Sign in");
    await press("Send the confirmation link again");
    await waitFor(() =>
      expect(
        page().getByRole("heading", { level: 1, name: "Check your e-mail" }),
      ).toBeTruthy(),
    );
    expect(
      page().getByText(
        "Check jane@example.com for a link to confirm your address.",
      ),
    ).toBeTruthy();
    expect(api.bodies("POST /send-verification-email")).toEqual([
      {
        email: "jane@example.com",
        callbackURL: "http://localhost/auth/verify-email",
      },
    ]);
  });

  it("goes on at once for a visitor already signed in with nowhere named to return to", async () => {
    await start("/auth/sign-in", {
      "GET /get-session": () => sessionOf("jane@example.com"),
    });
    await waitFor(() => expect(left).toEqual(["/"]));
  });

  it("asks a signed-in visitor with a return address whether to continue or switch account", async () => {
    await start("/auth/sign-in?returnTo=%2Freports", {
      "GET /get-session": () => sessionOf("jane@example.com"),
    });
    await waitFor(() =>
      expect(
        page().getByRole("heading", {
          level: 1,
          name: "Signed in as jane@example.com",
        }),
      ).toBeTruthy(),
    );
    expect(left).toEqual([]);
    await press("Use another account");
    expect(
      page().getByRole("heading", { level: 1, name: "Sign in" }),
    ).toBeTruthy();
    expect(page().getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("hides the links to pages the app turned off", async () => {
    await start(
      "/auth/sign-in",
      {},
      fixtureConfig({ pages: { signUp: false, forgotPassword: false } }),
    );
    expect(page().queryByRole("link", { name: "Create one" })).toBeNull();
    expect(page().queryByRole("link", { name: "Forgot password?" })).toBeNull();
  });

  it("takes a username when the app has them", async () => {
    const api = await start(
      "/auth/sign-in",
      {
        "POST /sign-in/username": () => ({
          body: { redirect: false, token: "t" },
        }),
      },
      fixtureConfig({
        description: fixtureDescription({
          signIn: { ...fixtureDescription().signIn, username: true },
        }),
      }),
    );
    type("E-mail or username", "jane_doe");
    type("Password", "secret-password");
    await press("Sign in");
    await waitFor(() => expect(left).toEqual(["/"]));
    expect(api.bodies("POST /sign-in/username")).toEqual([
      { username: "jane_doe", password: "secret-password", rememberMe: true },
    ]);
  });
});

describe("sign up", () => {
  it("checks the password's length and the app's fields with the server's rules first", async () => {
    const api = await start(
      "/auth/sign-up",
      {},
      fixtureConfig({
        description: fixtureDescription({
          signUp: { enabled: true, verifyEmail: true, fields: [appField()] },
        }),
      }),
    );
    expect(page().getByPlaceholderText("At least 8 characters")).toBeTruthy();
    type("Name", "Jane Doe");
    type("E-mail", "jane@example.com");
    type("Password", "short");
    type("Company", "x");
    await press("Create account");
    expect(page().getByText("Use at least 8 characters.")).toBeTruthy();
    expect(page().getByText("Use at least 2 characters.")).toBeTruthy();
    expect(document.activeElement?.getAttribute("name")).toBe("password");
    expect(api.bodies("POST /sign-up/email")).toHaveLength(0);
  });

  it("creates the account and says to check the inbox, whatever the address", async () => {
    const api = await start(
      "/auth/sign-up?returnTo=%2Fwelcome",
      { "POST /sign-up/email": () => ({ body: { token: null } }) },
      fixtureConfig({
        description: fixtureDescription({
          signUp: { enabled: true, verifyEmail: true, fields: [appField()] },
        }),
      }),
    );
    type("Name", " Jane Doe ");
    type("E-mail", "jane@example.com");
    type("Password", "a-long-enough-password");
    type("Company", " Example Ltd ");
    await press("Create account");
    await waitFor(() =>
      expect(
        page().getByText(
          "Check jane@example.com for a link to finish signing up.",
        ),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /sign-up/email")).toEqual([
      {
        name: "Jane Doe",
        email: "jane@example.com",
        password: "a-long-enough-password",
        callbackURL: "http://localhost/auth/verify-email?returnTo=%2Fwelcome",
        company: "Example Ltd",
      },
    ]);
  });

  it("goes straight on when the app does not ask for a confirmed address", async () => {
    await start(
      "/auth/sign-up",
      { "POST /sign-up/email": () => ({ body: { token: "t" } }) },
      fixtureConfig({
        description: fixtureDescription({
          signUp: { enabled: true, verifyEmail: false, fields: [] },
        }),
      }),
    );
    type("Name", "Jane Doe");
    type("E-mail", "jane@example.com");
    type("Password", "a-long-enough-password");
    await press("Create account");
    await waitFor(() => expect(left).toEqual(["/"]));
  });

  it("marks the fields the server names, and focuses the first", async () => {
    await start(
      "/auth/sign-up",
      {
        "POST /sign-up/email": () => ({
          status: 400,
          body: {
            code: "VALIDATION_ERROR",
            message: "Invalid body",
            fields: [
              { name: "company", message: "That company is not allowed." },
            ],
          },
        }),
      },
      fixtureConfig({
        description: fixtureDescription({
          signUp: { enabled: true, verifyEmail: true, fields: [appField()] },
        }),
      }),
    );
    type("Name", "Jane Doe");
    type("E-mail", "jane@example.com");
    type("Password", "a-long-enough-password");
    type("Company", "Example Ltd");
    await press("Create account");
    await waitFor(() =>
      expect(page().getByText("That company is not allowed.")).toBeTruthy(),
    );
    expect(document.activeElement?.getAttribute("name")).toBe("company");
  });

  /** A page in French holding `messages`, over a company field whose messages name keys. */
  const french = (messages: Record<string, string>) =>
    fixtureConfig({
      i18n: {
        ...fixtureI18n({ fr: messages }),
        option: "fr",
        locale: "fr",
        locales: ["en", "fr"],
      },
      description: fixtureDescription({
        signUp: {
          enabled: true,
          verifyEmail: true,
          fields: [
            appField({
              messages: {
                ...appField().messages,
                maxLength: "Use at most 40 characters.",
                minLength: "Use at least 2 characters.",
              },
              messageKeys: {
                maxLength: "app.fields.companyTooLong",
                minLength: "app.fields.companyTooShort",
              },
            }),
          ],
        },
      }),
    });

  it("words a field's keyed message in the language shown, with the rule's values, else in English", async () => {
    await start(
      "/auth/sign-up",
      {},
      french({ "app.fields.companyTooLong": "{limit} caractères au plus." }),
    );
    type("Company", "x".repeat(41));
    await press("Create account");
    await waitFor(() =>
      expect(page().getByText("40 caractères au plus.")).toBeTruthy(),
    );
    // No French for this key: the English the description carries.
    type("Company", "x");
    await press("Create account");
    await waitFor(() =>
      expect(page().getByText("Use at least 2 characters.")).toBeTruthy(),
    );
  });

  it("words the server's keyed answer in the language shown, and its English without the key's text", async () => {
    const answer = (key: string) => () => ({
      status: 400,
      body: {
        code: "VALIDATION_ERROR",
        message: "Use at most 40 characters.",
        fields: [
          {
            name: "company",
            message: "Use at most 40 characters.",
            keyword: "maxLength",
            key,
            params: { limit: 40 },
          },
        ],
      },
    });
    await start(
      "/auth/sign-up",
      { "POST /sign-up/email": answer("app.fields.companyTooLong") },
      french({ "app.fields.companyTooLong": "{limit} caractères au plus." }),
    );
    type("Name", "Jane Doe");
    type("E-mail", "jane@example.com");
    type("Password", "a-long-enough-password");
    type("Company", "Example Ltd");
    await press("Create account");
    await waitFor(() =>
      expect(page().getByText("40 caractères au plus.")).toBeTruthy(),
    );
    expect(document.activeElement?.getAttribute("name")).toBe("company");
  });

  it("says sign-up is closed when the app takes no new accounts", async () => {
    await start(
      "/auth/sign-up",
      {},
      fixtureConfig({ pages: { signUp: false, forgotPassword: true } }),
    );
    expect(
      page().getByRole("heading", { level: 1, name: "Sign-up is closed" }),
    ).toBeTruthy();
    expect(page().queryByRole("button", { name: "Create account" })).toBeNull();
  });
});

describe("forgot and reset password", () => {
  it("asks for a reset link and says the same thing whether or not an account uses the address", async () => {
    const api = await start("/auth/forgot-password?returnTo=%2Fbilling", {
      "POST /request-password-reset": () => ({ body: { status: true } }),
    });
    type("E-mail", "nobody@example.com");
    await press("Send reset link");
    await waitFor(() =>
      expect(
        page().getByText(
          "If an account uses nobody@example.com, we've sent it a link to reset the password.",
        ),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /request-password-reset")).toEqual([
      {
        email: "nobody@example.com",
        redirectTo: "http://localhost/auth/reset-password?returnTo=%2Fbilling",
      },
    ]);
    expect(page().queryByRole("button", { name: "Send again" })).toBeNull();
  });

  it("says a link was used or expired, and offers a new one", async () => {
    await start("/auth/reset-password?error=INVALID_TOKEN");
    expect(
      page().getByText(
        "This link isn't valid any more. It may have been used already. Ask for a new one.",
      ),
    ).toBeTruthy();
    expect(
      page()
        .getByRole("link", { name: "Ask for a new link" })
        .getAttribute("href"),
    ).toBe("/auth/forgot-password");
  });

  it("needs the e-mailed link's token", async () => {
    await start("/auth/reset-password");
    expect(
      page().getByText(
        "This page needs the link from your e-mail. Ask for a new one if it has expired.",
      ),
    ).toBeTruthy();
  });

  it("sets the new password after both entries agree", async () => {
    const api = await start("/auth/reset-password?token=reset-token-1", {
      "POST /reset-password": () => ({ body: { status: true } }),
    });
    type("New password", "a-new-long-password");
    type("Confirm password", "a-different-password");
    await press("Set new password");
    expect(page().getByText("The two passwords don't match.")).toBeTruthy();
    expect(document.activeElement?.getAttribute("name")).toBe("confirm");
    type("Confirm password", "a-new-long-password");
    await press("Set new password");
    await waitFor(() =>
      expect(
        page().getByText("Password changed. Sign in with your new password."),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /reset-password")).toEqual([
      { newPassword: "a-new-long-password", token: "reset-token-1" },
    ]);
  });
});

describe("the confirmation link, sign-out and problems", () => {
  it("lands a confirmed address on its way on", async () => {
    await start("/auth/verify-email?returnTo=%2Fhome");
    expect(page().getByText("Your e-mail address is confirmed.")).toBeTruthy();
    await press("Continue");
    expect(left).toEqual(["/home"]);
  });

  it("offers a new link for an expired one", async () => {
    const api = await start("/auth/verify-email?error=token_expired", {
      "POST /send-verification-email": () => ({ body: { status: true } }),
    });
    expect(
      page().getByText(
        "This link has expired. Ask for a new one. Enter your e-mail address and we'll send a new link.",
      ),
    ).toBeTruthy();
    type("E-mail", "jane@example.com");
    await press("Send a new link");
    await waitFor(() =>
      expect(
        page().getByRole("heading", { level: 1, name: "Check your e-mail" }),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /send-verification-email")).toHaveLength(1);
  });

  it("signs out only once asked, then offers to sign in again", async () => {
    const api = await start("/auth/sign-out", {
      "GET /get-session": () => sessionOf("jane@example.com"),
      "POST /sign-out": () => ({ body: { success: true } }),
    });
    await waitFor(() =>
      expect(page().getByText("Sign out of this device?")).toBeTruthy(),
    );
    expect(api.bodies("POST /sign-out")).toHaveLength(0);
    await press("Sign out");
    await waitFor(() =>
      expect(page().getByText("You're signed out.")).toBeTruthy(),
    );
    expect(api.bodies("POST /sign-out")).toHaveLength(1);
  });

  it("goes to afterSignOut once signed out, when the app names one", async () => {
    await start(
      "/auth/sign-out",
      {
        "GET /get-session": () => sessionOf("jane@example.com"),
        "POST /sign-out": () => ({ body: { success: true } }),
      },
      fixtureConfig({ afterSignOut: "/goodbye" }),
    );
    await waitFor(() =>
      expect(page().getByText("Sign out of this device?")).toBeTruthy(),
    );
    await press("Sign out");
    await waitFor(() => expect(left).toEqual(["/goodbye"]));
  });

  it("tells a visitor who is not signed in so, and asks nothing", async () => {
    const api = await start("/auth/sign-out");
    await waitFor(() =>
      expect(
        page().getByText("You're not signed in on this device."),
      ).toBeTruthy(),
    );
    expect(page().queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(page().getByRole("link", { name: "Sign in again" })).toBeTruthy();
    expect(api.bodies("POST /sign-out")).toHaveLength(0);
  });

  it("still asks when the session check fails", async () => {
    await start("/auth/sign-out", {
      "GET /get-session": () => ({
        status: 500,
        body: { code: "INTERNAL", message: "Internal server error" },
      }),
    });
    await waitFor(() =>
      expect(page().getByText("Sign out of this device?")).toBeTruthy(),
    );
  });

  it("explains a known problem code in words, and shows the code", async () => {
    await start("/auth/error?error=state_mismatch");
    expect(
      page().getByText(
        "The sign-in took too long or was started in another tab. Start again.",
      ),
    ).toBeTruthy();
    expect(page().getByText("Error code: state_mismatch")).toBeTruthy();
  });

  it("shows no code that is not one, only the general advice", async () => {
    await start("/auth/error?error=%3Cscript%3E");
    expect(
      page().getByText(
        "Start again from the sign-in page. If it keeps happening, contact the app's support.",
      ),
    ).toBeTruthy();
    expect(page().queryByText(/Error code/)).toBeNull();
  });
});
