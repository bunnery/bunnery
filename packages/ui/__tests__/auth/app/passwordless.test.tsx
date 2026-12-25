/**
 * The ways to sign in without a password, over a stand-in for better-auth:
 * another service (the browser leaves for the address better-auth gives,
 * with the return and error addresses absolute), a passkey (the options
 * turned into what `navigator.credentials` takes and the credential sent
 * back as JSON; a closed prompt said in words; no button where the browser
 * has no passkeys), the way this browser last signed in marked "Last used",
 * the sign-in page without a password form, and the pages that e-mail a
 * sign-in link and a sign-in code.
 */
import type { BootResult } from "../../../app/auth/boot";
import type { FakeApi, FakeHandler } from "./fakeApi";
import type { AuthUiConfig } from "../../../lib/auth/browser/config";
import type { AuthDescription } from "../../../lib/auth/browser/description";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { act, fireEvent, page, setupDom, visit, waitFor } from "./dom";
import { fakeApi } from "./fakeApi";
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
  document.cookie = "better-auth.last_used_login_method=; max-age=0; path=/";
  Reflect.deleteProperty(window, "PublicKeyCredential");
});

/** The configuration with the sign-in ways `signIn` turns on. */
function withMethods(signIn: Partial<AuthDescription["signIn"]>): AuthUiConfig {
  const base = fixtureDescription();
  return fixtureConfig({
    description: fixtureDescription({
      signIn: { ...base.signIn, ...signIn },
    }),
  });
}

/** Boots at `path` over `config`, with better-auth answering `routes`. */
async function start(
  path: string,
  config: AuthUiConfig,
  routes: Record<string, FakeHandler> = {},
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
  return page().getByLabelText(new RegExp(`^${label}\\s*\\*?$`));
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

/** Bytes as base64url, as a server writes them. */
function b64url(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** A browser with passkeys whose `navigator.credentials.get` answers `answer`. */
function installPasskeys(answer: () => Promise<unknown>): {
  calls: CredentialRequestOptions[];
} {
  const calls: CredentialRequestOptions[] = [];
  Object.defineProperty(window, "PublicKeyCredential", {
    configurable: true,
    value: function PublicKeyCredential() {},
  });
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: {
      get: (options: CredentialRequestOptions) => {
        calls.push(options);
        return answer();
      },
    },
  });
  return { calls };
}

describe("signing in with another service", () => {
  it("leaves for the address better-auth gives, with the return and error addresses absolute", async () => {
    const api = await start(
      "/auth/sign-in?returnTo=%2Freports",
      withMethods({
        social: [
          { id: "github", name: "GitHub", kind: "social" },
          { id: "example", name: "example", kind: "oauth2" },
        ],
      }),
      {
        "POST /sign-in/social": () => ({
          body: {
            url: "https://github.com/login/oauth/authorize?x=1",
            redirect: false,
          },
        }),
      },
    );
    expect(page().getByText("or")).toBeTruthy();
    await press("Continue with GitHub");
    await waitFor(() =>
      expect(left).toEqual(["https://github.com/login/oauth/authorize?x=1"]),
    );
    expect(api.bodies("POST /sign-in/social")).toEqual([
      {
        provider: "github",
        callbackURL: `${location.origin}/reports`,
        errorCallbackURL: `${location.origin}/auth/error`,
        disableRedirect: true,
      },
    ]);
    // A generic OAuth provider goes through the same route.
    expect(
      page().getByRole("button", { name: "Continue with example" }),
    ).toBeTruthy();
  });

  it("says a refused provider in words and stays", async () => {
    await start(
      "/auth/sign-in",
      withMethods({
        social: [{ id: "github", name: "GitHub", kind: "social" }],
      }),
      {
        "POST /sign-in/social": () => ({
          status: 404,
          body: { code: "PROVIDER_NOT_FOUND", message: "Provider not found" },
        }),
      },
    );
    await press("Continue with GitHub");
    await waitFor(() => expect(alertText()).not.toBe(""));
    expect(left).toEqual([]);
    expect(
      page()
        .getByRole("button", { name: "Continue with GitHub" })
        .hasAttribute("disabled"),
    ).toBe(false);
  });

  it("marks the way this browser last signed in", async () => {
    document.cookie = "better-auth.last_used_login_method=github; path=/";
    await start(
      "/auth/sign-in",
      withMethods({
        social: [
          { id: "github", name: "GitHub", kind: "social" },
          { id: "google", name: "Google", kind: "social" },
        ],
        lastMethodCookie: "better-auth.last_used_login_method",
      }),
    );
    const github = page().getByRole("button", { name: /Continue with GitHub/ });
    expect(github.textContent).toContain("Last used");
    const google = page().getByRole("button", { name: /Continue with Google/ });
    expect(google.textContent).not.toContain("Last used");
  });

  it("negative control: without the plugin's cookie name nothing is marked", async () => {
    document.cookie = "better-auth.last_used_login_method=github; path=/";
    await start(
      "/auth/sign-in",
      withMethods({
        social: [{ id: "github", name: "GitHub", kind: "social" }],
      }),
    );
    expect(
      page().getByRole("button", { name: /Continue with GitHub/ }).textContent,
    ).not.toContain("Last used");
  });
});

describe("signing in with a passkey", () => {
  const OPTIONS = {
    challenge: b64url([1, 2, 3, 4]),
    rpId: "localhost",
    allowCredentials: [{ id: b64url([9, 8, 7]), type: "public-key" }],
    userVerification: "preferred",
  };

  it("asks the browser with the options as bytes, sends the credential back as JSON, and goes on", async () => {
    const { calls } = installPasskeys(async () => ({
      id: "cred-1",
      rawId: new Uint8Array([9, 8, 7]).buffer,
      type: "public-key",
      authenticatorAttachment: "platform",
      getClientExtensionResults: () => ({}),
      response: {
        clientDataJSON: new Uint8Array([1]).buffer,
        authenticatorData: new Uint8Array([2]).buffer,
        signature: new Uint8Array([3]).buffer,
        userHandle: new Uint8Array([4]).buffer,
      },
    }));
    const api = await start(
      "/auth/sign-in?returnTo=%2Freports",
      withMethods({ passkey: true }),
      {
        "GET /passkey/generate-authenticate-options": () => ({ body: OPTIONS }),
        "POST /passkey/verify-authentication": () => ({
          body: { session: { id: "s" }, user: { id: "u" } },
        }),
      },
    );
    await press("Sign in with a passkey");
    await waitFor(() => expect(left).toEqual(["/reports"]));
    const publicKey = calls[0]!.publicKey!;
    expect([...new Uint8Array(publicKey.challenge as ArrayBuffer)]).toEqual([
      1, 2, 3, 4,
    ]);
    expect([
      ...new Uint8Array(publicKey.allowCredentials![0]!.id as ArrayBuffer),
    ]).toEqual([9, 8, 7]);
    expect(api.bodies("POST /passkey/verify-authentication")).toEqual([
      {
        response: {
          id: "cred-1",
          rawId: b64url([9, 8, 7]),
          type: "public-key",
          authenticatorAttachment: "platform",
          clientExtensionResults: {},
          response: {
            clientDataJSON: b64url([1]),
            authenticatorData: b64url([2]),
            signature: b64url([3]),
            userHandle: b64url([4]),
          },
        },
      },
    ]);
  });

  it("uses the browser's own JSON parser where it has one", async () => {
    const parsed: unknown[] = [];
    installPasskeys(async () => null);
    Object.assign(window.PublicKeyCredential, {
      parseRequestOptionsFromJSON: (json: unknown) => {
        parsed.push(json);
        return { challenge: new Uint8Array([7]).buffer };
      },
    });
    await start("/auth/sign-in", withMethods({ passkey: true }), {
      "GET /passkey/generate-authenticate-options": () => ({ body: OPTIONS }),
    });
    await press("Sign in with a passkey");
    await waitFor(() => expect(parsed).toEqual([OPTIONS]));
    // The browser gave no credential: said as a closed prompt.
    await waitFor(() => expect(alertText()).toContain("passkey prompt"));
  });

  it("says a closed prompt in words and sends nothing", async () => {
    installPasskeys(async () => {
      throw new DOMException("closed", "NotAllowedError");
    });
    const api = await start("/auth/sign-in", withMethods({ passkey: true }), {
      "GET /passkey/generate-authenticate-options": () => ({ body: OPTIONS }),
    });
    await press("Sign in with a passkey");
    await waitFor(() =>
      expect(alertText()).toBe(
        "The passkey prompt was closed before it finished. Try again, or sign in another way.",
      ),
    );
    expect(api.bodies("POST /passkey/verify-authentication")).toHaveLength(0);
  });

  it("shows no passkey button where the browser has no passkeys", async () => {
    await start("/auth/sign-in", withMethods({ passkey: true }));
    expect(
      page().queryByRole("button", { name: "Sign in with a passkey" }),
    ).toBeNull();
  });
});

describe("the sign-in page without passwords", () => {
  it("shows the other ways alone, with no rule above them", async () => {
    await start(
      "/auth/sign-in",
      withMethods({
        email: false,
        magicLink: true,
        social: [{ id: "github", name: "GitHub", kind: "social" }],
      }),
    );
    expect(page().queryByLabelText(/^Password/)).toBeNull();
    expect(page().queryByText("or")).toBeNull();
    expect(
      page().getByRole("link", { name: "E-mail me a sign-in link" }),
    ).toBeTruthy();
  });
});

describe("the sign-in link page", () => {
  it("checks the address, asks better-auth for a link, then says to check the inbox", async () => {
    const api = await start(
      "/auth/sign-in/link?returnTo=%2Freports",
      withMethods({ magicLink: true }),
      { "POST /sign-in/magic-link": () => ({ body: { status: true } }) },
    );
    await press("E-mail me a link");
    expect(page().getByText("Enter your e-mail address.")).toBeTruthy();
    await type("E-mail", "jane@example.com");
    await press("E-mail me a link");
    await waitFor(() =>
      expect(
        page().getByText(
          "If jane@example.com can sign in here, we've sent it a link that signs you in.",
        ),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /sign-in/magic-link")).toEqual([
      {
        email: "jane@example.com",
        callbackURL: `${location.origin}/reports`,
        errorCallbackURL: `${location.origin}/auth/error`,
      },
    ]);
    // A sign-in link is not sent again from there.
    expect(page().queryByRole("button", { name: /Send/ })).toBeNull();
  });

  it("is not a page without the plugin", async () => {
    await start("/auth/sign-in/link", fixtureConfig());
    expect(
      page().getByRole("heading", { level: 1, name: "Page not found" }),
    ).toBeTruthy();
  });
});

describe("the sign-in code page", () => {
  it("sends a code to the address, signs in with it once whole, and goes on", async () => {
    const api = await start(
      "/auth/sign-in/code?returnTo=%2Freports",
      withMethods({ emailCode: true }),
      {
        "POST /email-otp/send-verification-otp": () => ({
          body: { success: true },
        }),
        "POST /sign-in/email-otp": () => ({
          body: { token: "token-not-a-real-secret", user: { id: "u" } },
        }),
      },
    );
    await type("E-mail", "jane@example.com");
    await press("E-mail me a code");
    await waitFor(() =>
      expect(
        page().getByText("Enter the 6-digit code we sent to jane@example.com."),
      ).toBeTruthy(),
    );
    await type("Code", "123456");
    await waitFor(() => expect(left).toEqual(["/reports"]));
    expect(api.bodies("POST /email-otp/send-verification-otp")).toEqual([
      { email: "jane@example.com", type: "sign-in" },
    ]);
    expect(api.bodies("POST /sign-in/email-otp")).toEqual([
      { email: "jane@example.com", otp: "123456" },
    ]);
  });

  it("says a wrong code in words, clears it, and can go back to change the address", async () => {
    await start("/auth/sign-in/code", withMethods({ emailCode: true }), {
      "POST /email-otp/send-verification-otp": () => ({
        body: { success: true },
      }),
      "POST /sign-in/email-otp": () => ({
        status: 400,
        body: { code: "INVALID_OTP", message: "Invalid OTP" },
      }),
    });
    await type("E-mail", "jane@example.com");
    await press("E-mail me a code");
    await waitFor(() => expect(field("Code")).toBeTruthy());
    await type("Code", "000000");
    await waitFor(() =>
      expect(alertText()).toBe(
        "That code isn't right. Check it and try again.",
      ),
    );
    expect((field("Code") as HTMLInputElement).value).toBe("");
    await press("Use another address");
    expect(
      page().getByRole("button", { name: "E-mail me a code" }),
    ).toBeTruthy();
  });
});
