/**
 * The account's security page over a stand-in for better-auth: the password
 * change (checked first, "sign out of all other devices" sent, and told
 * plainly to an account without a password), the e-mail change (the
 * address in use refused, the new one written to), a change better-auth
 * keeps for a recent sign-in (a link to sign in again and come back),
 * passkeys (the empty list, one added through the browser's prompt, one
 * renamed (a blank name refused, Escape, a refusal in words), one
 * removed) and linked accounts (linking leaves for the provider, unlinking
 * is sent).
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
  Reflect.deleteProperty(window, "PublicKeyCredential");
});

/** The password account, and a GitHub one when `github`. */
function accounts(github = false) {
  return [
    { id: "a1", providerId: "credential", accountId: "user-1" },
    ...(github ? [{ id: "a2", providerId: "github", accountId: "gh-7" }] : []),
  ];
}

/** Boots the security page with every section on, signed in as Jane. */
async function start(
  routes: Record<string, FakeHandler> = {},
  overrides: Partial<AuthUiConfig> = {},
): Promise<FakeApi> {
  const base = fixtureDescription();
  const config = fixtureConfig({
    ...overrides,
    description: fixtureDescription({
      signIn: {
        ...base.signIn,
        social: [{ id: "github", name: "GitHub", kind: "social" }],
      },
      account: {
        ...base.account,
        changeEmail: true,
        passkeys: true,
        linkSocial: true,
      },
    }),
  });
  const api = fakeApi({
    "GET /get-session": () => sessionOf("jane@example.com"),
    "GET /list-accounts": () => ({ body: accounts() }),
    "GET /passkey/list-user-passkeys": () => ({ body: [] }),
    ...routes,
  });
  visit("/auth/account/security");
  writeShell(config);
  await act(async () => {
    started = boot({ client: { fetch: api.fetch } });
  });
  await waitFor(() =>
    expect(page().getByRole("heading", { name: "Password" })).toBeTruthy(),
  );
  return api;
}

/** The field labelled `label`, whether or not its label carries the required mark. */
function field(label: string): HTMLInputElement {
  return page().getByLabelText(
    new RegExp(`^${label}\\s*\\*?$`),
  ) as HTMLInputElement;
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

/** A browser with passkeys whose `navigator.credentials.create` answers `answer`. */
function installPasskeys(answer: () => Promise<unknown>) {
  Object.defineProperty(window, "PublicKeyCredential", {
    configurable: true,
    value: function PublicKeyCredential() {},
  });
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: { create: answer, get: async () => null },
  });
}

describe("the password", () => {
  it("checks the new one first, then changes it and signs other devices out", async () => {
    const api = await start({
      "POST /change-password": () => ({ body: { token: null } }),
    });
    await type("Current password", "an-old-password");
    await type("New password", "short");
    await press("Change password");
    expect(api.bodies("POST /change-password")).toHaveLength(0);
    await type("New password", "a-much-longer-password");
    await press("Change password");
    await waitFor(() =>
      expect(page().getByText("Your password is changed.")).toBeTruthy(),
    );
    expect(api.bodies("POST /change-password")).toEqual([
      {
        currentPassword: "an-old-password",
        newPassword: "a-much-longer-password",
        revokeOtherSessions: true,
      },
    ]);
    expect(field("Current password").value).toBe("");
  });

  it("offers to sign in again when the change needs a recent sign-in", async () => {
    await start({
      "POST /change-password": () => ({
        status: 403,
        body: { code: "SESSION_NOT_FRESH", message: "Session is not fresh" },
      }),
    });
    await type("Current password", "an-old-password");
    await type("New password", "a-much-longer-password");
    await press("Change password");
    await waitFor(() =>
      expect(
        page().getByText("This change needs a recent sign-in."),
      ).toBeTruthy(),
    );
    expect(
      page().getByRole("link", { name: "Sign in again" }).getAttribute("href"),
    ).toBe("/auth/sign-in?returnTo=%2Fauth%2Faccount%2Fsecurity");
  });

  it("with a step-up handler, offers to confirm it's you instead, and comes back", async () => {
    await start(
      {
        "POST /change-password": () => ({
          status: 403,
          body: { code: "SESSION_NOT_FRESH", message: "Session is not fresh" },
        }),
      },
      { stepUp: { endpoint: "/step-up" } },
    );
    await type("Current password", "an-old-password");
    await type("New password", "a-much-longer-password");
    await press("Change password");
    await waitFor(() =>
      expect(
        page().getByText("This change needs a recent sign-in."),
      ).toBeTruthy(),
    );
    expect(
      page()
        .getByRole("link", { name: "Confirm it's you" })
        .getAttribute("href"),
    ).toBe("/auth/confirm?returnTo=%2Fauth%2Faccount%2Fsecurity");
    expect(page().queryByRole("link", { name: "Sign in again" })).toBeNull();
  });

  it("a session that ended still signs in again, step-up handler or not", async () => {
    await start(
      {
        "POST /change-password": () => ({
          status: 401,
          body: { code: "SESSION_EXPIRED", message: "Session expired" },
        }),
      },
      { stepUp: { endpoint: "/step-up" } },
    );
    await type("Current password", "an-old-password");
    await type("New password", "a-much-longer-password");
    await press("Change password");
    await waitFor(() =>
      expect(
        page()
          .getByRole("link", { name: "Sign in again" })
          .getAttribute("href"),
      ).toBe("/auth/sign-in?returnTo=%2Fauth%2Faccount%2Fsecurity"),
    );
    expect(page().queryByRole("link", { name: "Confirm it's you" })).toBeNull();
  });

  it("tells an account without a password so, with no form", async () => {
    await start({
      "GET /list-accounts": () => ({
        body: [{ id: "a2", providerId: "github", accountId: "gh-7" }],
      }),
    });
    expect(page().getByText("You sign in without a password.")).toBeTruthy();
    expect(page().queryByLabelText(/^Current password/)).toBeNull();
  });
});

describe("the e-mail address", () => {
  it("refuses the address in use, then asks better-auth to write to the new one", async () => {
    const api = await start({
      "POST /change-email": () => ({ body: { status: true } }),
    });
    expect(page().getByText("We write to jane@example.com.")).toBeTruthy();
    await type("New e-mail address", "Jane@Example.com");
    await press("Change e-mail");
    expect(page().getByText("That's the address you have now.")).toBeTruthy();
    await type("New e-mail address", "jane.doe@example.com");
    await press("Change e-mail");
    await waitFor(() =>
      expect(
        page().getByText(
          "Check jane.doe@example.com for a link that confirms the change.",
        ),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /change-email")).toEqual([
      {
        newEmail: "jane.doe@example.com",
        callbackURL: `${location.origin}/auth/account/security`,
      },
    ]);
  });

  it("says why when better-auth cannot confirm the change, rather than to try again", async () => {
    // better-auth 1.7's answer with no sendVerificationEmail: a message, no code.
    await start({
      "POST /change-email": () => ({
        status: 400,
        body: { message: "Verification email isn't enabled" },
      }),
    });
    await type("New e-mail address", "jane.doe@example.com");
    await press("Change e-mail");
    await waitFor(() =>
      expect(
        page().getByText("This app doesn't send confirmation e-mails."),
      ).toBeTruthy(),
    );
    expect(page().queryByText("Something went wrong. Try again.")).toBeNull();
  });
});

describe("passkeys", () => {
  it("lists none, adds one through the browser's prompt, and removes it", async () => {
    let passkeys: { id: string; name: string; createdAt: string }[] = [];
    installPasskeys(async () => ({
      id: "cred-1",
      rawId: new Uint8Array([9]).buffer,
      type: "public-key",
      getClientExtensionResults: () => ({}),
      response: {
        clientDataJSON: new Uint8Array([1]).buffer,
        attestationObject: new Uint8Array([2]).buffer,
        getTransports: () => ["internal"],
      },
    }));
    const api = await start({
      "GET /passkey/list-user-passkeys": () => ({ body: passkeys }),
      "GET /passkey/generate-register-options": () => ({
        body: {
          challenge: "AQID",
          rp: { name: "Example", id: "localhost" },
          user: { id: "dXNlcg", name: "jane@example.com", displayName: "Jane" },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        },
      }),
      "POST /passkey/verify-registration": () => {
        passkeys = [
          { id: "pk-1", name: "Laptop", createdAt: new Date().toISOString() },
        ];
        return { body: { id: "pk-1" } };
      },
      "POST /passkey/delete-passkey": () => {
        passkeys = [];
        return { body: { status: true } };
      },
    });
    await waitFor(() =>
      expect(page().getByText("No passkeys yet")).toBeTruthy(),
    );
    await press("Add a passkey");
    await waitFor(() =>
      expect(page().getByText("Your passkey is added.")).toBeTruthy(),
    );
    const [sent] = api.bodies("POST /passkey/verify-registration") as {
      response: { id: string; response: { attestationObject: string } };
    }[];
    expect(sent!.response.id).toBe("cred-1");
    expect(sent!.response.response.attestationObject).toBe("Ag");
    await press("Remove Laptop");
    await waitFor(() =>
      expect(page().getByText("Laptop is removed.")).toBeTruthy(),
    );
    expect(api.bodies("POST /passkey/delete-passkey")).toEqual([
      { id: "pk-1" },
    ]);
  });

  it("says a closed prompt in words and registers nothing", async () => {
    installPasskeys(async () => null);
    const api = await start({
      "GET /passkey/generate-register-options": () => ({
        body: {
          challenge: "AQID",
          rp: { name: "Example" },
          user: { id: "dXNlcg", name: "jane@example.com", displayName: "Jane" },
          pubKeyCredParams: [],
        },
      }),
    });
    await press("Add a passkey");
    await waitFor(() =>
      expect(
        page().getByText("The passkey prompt was closed before it finished."),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /passkey/verify-registration")).toHaveLength(0);
  });

  it("renames one: a blank name refused beside the field, Escape puts the row back, the trimmed name saved", async () => {
    installPasskeys(async () => null);
    let passkeys = [
      { id: "pk-1", name: "Laptop", createdAt: new Date().toISOString() },
    ];
    const api = await start({
      "GET /passkey/list-user-passkeys": () => ({ body: passkeys }),
      "POST /passkey/update-passkey": (body) => {
        const { id, name } = body as { id: string; name: string };
        passkeys = passkeys.map((each) =>
          each.id === id ? { ...each, name } : each,
        );
        return { body: { passkey: passkeys[0] } };
      },
    });
    await waitFor(() => expect(page().getByText("Laptop")).toBeTruthy());

    // Escape closes the form unchanged, and the focus goes back to "Rename".
    await press("Rename Laptop");
    expect(field("Passkey name").value).toBe("Laptop");
    expect(document.activeElement).toBe(field("Passkey name"));
    await act(async () => {
      fireEvent.keyDown(field("Passkey name"), { key: "Escape" });
    });
    expect(page().queryByLabelText(/^Passkey name/)).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        page().getByRole("button", { name: "Rename Laptop" }),
      ),
    );

    // A blank name is refused beside the field and nothing is sent.
    await press("Rename Laptop");
    await type("Passkey name", "   ");
    await press("Save name");
    expect(page().getByText("Enter a name for the passkey.")).toBeTruthy();
    expect(field("Passkey name").getAttribute("aria-invalid")).toBe("true");
    expect(api.bodies("POST /passkey/update-passkey")).toHaveLength(0);

    await type("Passkey name", "  Work laptop  ");
    await press("Save name");
    await waitFor(() =>
      expect(
        page().getByText("The passkey is now called Work laptop."),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /passkey/update-passkey")).toEqual([
      { id: "pk-1", name: "Work laptop" },
    ]);
    await waitFor(() =>
      expect(
        page().getByRole("button", { name: "Rename Work laptop" }),
      ).toBeTruthy(),
    );
  });

  it("keeps the rename form open and says why when better-auth refuses the name", async () => {
    installPasskeys(async () => null);
    const api = await start({
      "GET /passkey/list-user-passkeys": () => ({
        body: [{ id: "pk-1", name: "", createdAt: new Date().toISOString() }],
      }),
      "POST /passkey/update-passkey": () => ({
        status: 401,
        body: { code: "PASSKEY_NOT_FOUND", message: "Passkey not found" },
      }),
    });
    // A passkey with no name is shown by the word "Passkey", and the field starts empty.
    await waitFor(() =>
      expect(
        page().getByRole("button", { name: "Rename Passkey" }),
      ).toBeTruthy(),
    );
    await press("Rename Passkey");
    expect(field("Passkey name").value).toBe("");
    await type("Passkey name", "Phone");
    await press("Save name");
    await waitFor(() =>
      expect(
        page().getByText(
          "That passkey isn't one this account has. Sign in another way, then add it.",
        ),
      ).toBeTruthy(),
    );
    expect(field("Passkey name").value).toBe("Phone");
    expect(api.bodies("POST /passkey/update-passkey")).toHaveLength(1);
  });

  it("has no section where the browser has no passkeys", async () => {
    await start();
    expect(page().queryByRole("heading", { name: "Passkeys" })).toBeNull();
  });
});

describe("linked accounts", () => {
  it("links a service by leaving for it", async () => {
    const api = await start({
      "POST /link-social": () => ({
        body: {
          url: "https://github.com/login/oauth/authorize?x=2",
          redirect: false,
        },
      }),
    });
    await press("Link GitHub");
    await waitFor(() =>
      expect(left).toEqual(["https://github.com/login/oauth/authorize?x=2"]),
    );
    expect(api.bodies("POST /link-social")).toEqual([
      {
        provider: "github",
        callbackURL: `${location.origin}/auth/account/security`,
        errorCallbackURL: `${location.origin}/auth/error`,
        disableRedirect: true,
      },
    ]);
  });

  it("unlinks a linked one", async () => {
    let github = true;
    const api = await start({
      "GET /list-accounts": () => ({ body: accounts(github) }),
      "POST /unlink-account": () => {
        github = false;
        return { body: { status: true } };
      },
    });
    expect(page().getByText("Linked")).toBeTruthy();
    await press("Unlink GitHub");
    await waitFor(() =>
      expect(page().getByText("GitHub is unlinked.")).toBeTruthy(),
    );
    expect(api.bodies("POST /unlink-account")).toEqual([
      { providerId: "github", accountId: "gh-7" },
    ]);
    await waitFor(() =>
      expect(page().getByRole("button", { name: "Link GitHub" })).toBeTruthy(),
    );
  });
});
