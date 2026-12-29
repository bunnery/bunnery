/**
 * The account pages over a stand-in for better-auth: a signed-out visitor
 * is sent to sign in and back; the profile saves the name and the app's
 * profile fields with `/update-user`, checks them first and marks what the
 * server refuses; the sessions page lists the devices with this one first
 * and marked, signs one or all of the others out, says when only this one
 * is signed in, pages a long list, and offers to try again when the list
 * fails.
 */
import type { BootResult } from "../../../app/auth/boot";
import type { FakeApi, FakeHandler } from "./fakeApi";
import type { AuthUiConfig } from "../../../lib/auth/browser/config";
import { afterEach, describe, expect, it } from "bun:test";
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

afterEach(async () => {
  await act(async () => started?.root.unmount());
  started = null;
});

/** Boots at `path`, signed in as Jane unless `routes` says otherwise. */
async function start(
  path: string,
  routes: Record<string, FakeHandler> = {},
  config: AuthUiConfig = fixtureConfig(),
): Promise<FakeApi> {
  const api = fakeApi({
    "GET /get-session": () => sessionOf("jane@example.com"),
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
function field(label: string): HTMLInputElement {
  return page().getByLabelText(
    new RegExp(`^${label}\\s*\\*?$`),
  ) as HTMLInputElement;
}

/** Presses the button named `name`. */
async function press(name: string | RegExp) {
  await act(async () => {
    fireEvent.click(page().getByRole("button", { name }));
  });
}

/** A listed session from `agent`, signed in `minutesAgo`. */
function listed(id: string, agent: string, minutesAgo = 5) {
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  return {
    id,
    token: id === "session-1" ? "token-not-a-real-secret" : `token-${id}`,
    userId: "user-1",
    userAgent: agent,
    ipAddress: "203.0.113.7",
    createdAt: at,
    updatedAt: at,
    expiresAt: at,
  };
}

const FIREFOX_LINUX =
  "Mozilla/5.0 (X11; Linux x86_64; rv:134.0) Gecko/20100101 Firefox/134.0";
const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";

describe("the account pages signed out", () => {
  it("send the visitor to sign in, and back to the page they opened", async () => {
    await start("/auth/account/sessions", {
      "GET /get-session": () => ({ body: null }),
    });
    await waitFor(() =>
      expect(page().getByText("Sign in to see your account.")).toBeTruthy(),
    );
    const link = page().getByRole("link", { name: "Sign in" });
    expect(link.getAttribute("href")).toBe(
      "/auth/sign-in?returnTo=%2Fauth%2Faccount%2Fsessions",
    );
  });
});

describe("the profile page", () => {
  it("starts from the user's values, saves them with /update-user and says so", async () => {
    const config = fixtureConfig({
      description: fixtureDescription({
        account: {
          ...fixtureDescription().account,
          profileFields: [
            appField({ required: false, signUp: false, minLength: null }),
            appField({
              name: "plan",
              label: "Plan",
              required: false,
              signUp: false,
              minLength: null,
              profile: "show",
            }),
          ],
        },
      }),
    });
    const api = await start(
      "/auth/account",
      {
        "GET /get-session": () =>
          sessionOf("jane@example.com", {
            company: "Example Ltd",
            plan: "Team",
          }),
        "POST /update-user": () => ({ body: { status: true } }),
      },
      config,
    );
    await waitFor(() => expect(field("Name").value).toBe("Jane Doe"));
    expect(field("E-mail").value).toBe("jane@example.com");
    expect(field("E-mail").readOnly).toBe(true);
    expect(field("Company").value).toBe("Example Ltd");
    // A field the app shows but does not let the person change.
    expect(field("Plan").value).toBe("Team");
    expect(field("Plan").disabled).toBe(true);
    // The section menu marks where the person is.
    expect(
      page()
        .getByRole("navigation", { name: "Your account" })
        .querySelector('[aria-current="page"]')?.textContent,
    ).toBe("Profile");

    await act(async () => {
      fireEvent.change(field("Name"), { target: { value: "  Jane Q. Doe " } });
    });
    await press("Save changes");
    await waitFor(() =>
      expect(page().getByText("Your profile is saved.")).toBeTruthy(),
    );
    expect(api.bodies("POST /update-user")).toEqual([
      { name: "Jane Q. Doe", company: "Example Ltd" },
    ]);
  });

  it("keeps the page and its saved line while the session is read again", async () => {
    let reads = 0;
    let release: (() => void) | null = null;
    await start("/auth/account", {
      "GET /get-session": async () => {
        reads += 1;
        // The read after the save hangs until released: the page must stay.
        if (reads > 1) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return sessionOf("jane@example.com");
      },
      "POST /update-user": () => ({ body: { status: true } }),
    });
    await waitFor(() => expect(field("Name").value).toBe("Jane Doe"));
    await act(async () => {
      fireEvent.change(field("Name"), { target: { value: "Jane Q. Doe" } });
    });
    await press("Save changes");
    await waitFor(() =>
      expect(page().getByText("Your profile is saved.")).toBeTruthy(),
    );
    await waitFor(() => expect(release).not.toBeNull());
    // Mid re-read: the form and the line are still there, no skeleton.
    expect(field("Name")).toBeTruthy();
    expect(page().getByText("Your profile is saved.")).toBeTruthy();
    await act(async () => release!());
    expect(page().getByText("Your profile is saved.")).toBeTruthy();
  });

  it("words a keyed field message in the language shown, before sending and from the server", async () => {
    const config = fixtureConfig({
      i18n: {
        ...fixtureI18n({
          fr: { "app.fields.companyTooLong": "{limit} caractères au plus." },
        }),
        option: "fr",
        locale: "fr",
        locales: ["en", "fr"],
      },
      description: fixtureDescription({
        account: {
          ...fixtureDescription().account,
          profileFields: [
            appField({
              required: false,
              signUp: false,
              minLength: null,
              messageKeys: {
                maxLength: "app.fields.companyTooLong",
                pattern: "app.fields.companyPattern",
              },
            }),
          ],
        },
      }),
    });
    const api = await start(
      "/auth/account",
      {
        "POST /update-user": () => ({
          status: 400,
          body: {
            code: "VALIDATION_ERROR",
            message: "Use letters only.",
            fields: [
              {
                name: "company",
                message: "Use letters only.",
                keyword: "pattern",
                key: "app.fields.companyPattern",
              },
            ],
          },
        }),
      },
      config,
    );
    await waitFor(() => expect(field("Name").value).toBe("Jane Doe"));
    await act(async () => {
      fireEvent.change(field("Company"), { target: { value: "x".repeat(41) } });
    });
    await press("Save changes");
    expect(page().getByText("40 caractères au plus.")).toBeTruthy();
    expect(api.bodies("POST /update-user")).toHaveLength(0);
    // The server's key has no French: its English shows.
    await act(async () => {
      fireEvent.change(field("Company"), { target: { value: "Example" } });
    });
    await press("Save changes");
    await waitFor(() =>
      expect(page().getByText("Use letters only.")).toBeTruthy(),
    );
  });

  it("refuses an empty name before sending anything", async () => {
    const api = await start("/auth/account", {
      "POST /update-user": () => ({ body: { status: true } }),
    });
    await waitFor(() => expect(field("Name").value).toBe("Jane Doe"));
    await act(async () => {
      fireEvent.change(field("Name"), { target: { value: " " } });
    });
    await press("Save changes");
    expect(page().getByText("Enter your name.")).toBeTruthy();
    expect(api.bodies("POST /update-user")).toHaveLength(0);
  });
});

describe("the sessions page", () => {
  it("lists this device first and marked, and signs another out", async () => {
    let sessions = [
      listed("session-2", SAFARI_IPHONE, 60),
      listed("session-1", FIREFOX_LINUX, 1),
    ];
    const api = await start("/auth/account/sessions", {
      "GET /list-sessions": () => ({ body: sessions }),
      "POST /revoke-session": (body) => {
        const { token } = body as { token: string };
        sessions = sessions.filter((session) => session.token !== token);
        return { body: { status: true } };
      },
    });
    await waitFor(() =>
      expect(page().getAllByRole("listitem")).toHaveLength(2),
    );
    const [first, second] = page().getAllByRole("listitem");
    expect(first!.textContent).toContain("Firefox on Linux");
    expect(first!.textContent).toContain("This device");
    expect(first!.textContent).toContain("From 203.0.113.7");
    expect(second!.textContent).toContain("Safari on iPhone");
    // This device has no sign-out of its own here.
    expect(
      page().queryByRole("button", { name: "Sign out Firefox on Linux" }),
    ).toBeNull();
    expect(
      page().getByRole("button", { name: "Sign out Safari on iPhone" }),
    ).toBeTruthy();

    await press("Sign out Safari on iPhone");
    await waitFor(() =>
      expect(page().getByText("Safari on iPhone is signed out.")).toBeTruthy(),
    );
    expect(api.bodies("POST /revoke-session")).toEqual([
      { token: "token-session-2" },
    ]);
    await waitFor(() =>
      expect(page().getByText("Only this device is signed in")).toBeTruthy(),
    );
    expect(
      page().queryByRole("button", { name: "Sign out all other devices" }),
    ).toBeNull();
  });

  it("signs every other device out at once", async () => {
    const api = await start("/auth/account/sessions", {
      "GET /list-sessions": () => ({
        body: [
          listed("session-1", FIREFOX_LINUX),
          listed("session-2", SAFARI_IPHONE),
          listed("session-3", "curl/8.5.0"),
        ],
      }),
      "POST /revoke-other-sessions": () => ({ body: { status: true } }),
    });
    await waitFor(() =>
      expect(page().getAllByRole("listitem")).toHaveLength(3),
    );
    expect(page().getByText("Unknown device")).toBeTruthy();
    await press("Sign out all other devices");
    await waitFor(() =>
      expect(
        page().getByText("Every other device is signed out."),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /revoke-other-sessions")).toEqual([{}]);
  });

  it("pages a long list, ten at a time", async () => {
    await start("/auth/account/sessions", {
      "GET /list-sessions": () => ({
        body: [
          listed("session-1", FIREFOX_LINUX),
          ...Array.from({ length: 13 }, (_, i) =>
            listed(`session-${i + 2}`, SAFARI_IPHONE, i + 2),
          ),
        ],
      }),
    });
    await waitFor(() =>
      expect(page().getAllByRole("listitem")).toHaveLength(10),
    );
    expect(
      page().getByRole("navigation", { name: "Pages of devices" }),
    ).toBeTruthy();
  });

  it("says a list that failed in words and loads it again", async () => {
    let fail = true;
    await start("/auth/account/sessions", {
      "GET /list-sessions": () =>
        fail
          ? { status: 500, body: { message: "down" } }
          : { body: [listed("session-1", FIREFOX_LINUX)] },
    });
    await waitFor(() =>
      expect(
        page().getByText("We couldn't load the devices signed in."),
      ).toBeTruthy(),
    );
    fail = false;
    await press("Try again");
    await waitFor(() =>
      expect(page().getByText("Only this device is signed in")).toBeTruthy(),
    );
  });

  it("a session too old to list them: confirm it's you, and come back", async () => {
    await start(
      "/auth/account/sessions",
      {
        "GET /list-sessions": () => ({
          status: 403,
          body: { code: "SESSION_NOT_FRESH", message: "Session is not fresh" },
        }),
      },
      fixtureConfig({ stepUp: { endpoint: "/step-up" } }),
    );
    await waitFor(() =>
      expect(
        page().getByText(
          "Seeing the devices signed in needs a recent sign-in.",
        ),
      ).toBeTruthy(),
    );
    expect(
      page()
        .getByRole("link", { name: "Confirm it's you" })
        .getAttribute("href"),
    ).toBe("/auth/confirm?returnTo=%2Fauth%2Faccount%2Fsessions");
    // The page's one way on, drawn as its primary button (a touch-sized
    // target on a phone), not a bare text link.
    expect(
      page().getByRole("link", { name: "Confirm it's you" }).className,
    ).toBe("btn btn-primary auth-submit");
    expect(page().queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("without a step-up handler, the same list offers to sign in again", async () => {
    await start("/auth/account/sessions", {
      "GET /list-sessions": () => ({
        status: 403,
        body: { code: "SESSION_NOT_FRESH", message: "Session is not fresh" },
      }),
    });
    await waitFor(() =>
      expect(
        page()
          .getByRole("link", { name: "Sign in again" })
          .getAttribute("href"),
      ).toBe("/auth/sign-in?returnTo=%2Fauth%2Faccount%2Fsessions"),
    );
  });
});
