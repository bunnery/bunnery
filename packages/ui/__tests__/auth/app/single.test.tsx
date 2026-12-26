/**
 * One sign-in page in a host's own layout: `<AuthUiProvider>` with
 * `<SignInForm>` and the others from `@bunnery/ui/auth/embed`, over a
 * stand-in for better-auth. The page draws in its own
 * `<div data-bun-ui="auth">` among the host's markup, titled with an `h2`
 * and leaving the tab's title alone; its links go to the host's `hrefs`,
 * query kept; signing in calls the page's `onSignedIn` (else the
 * provider's) and `useAuthUi()` sees the new session; `signOut()` signs
 * out; and a configuration that fails to load offers a retry.
 */
import type { FakeHandler } from "./fakeApi";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { act, fireEvent, page, render, setupDom, visit, waitFor } from "./dom";
import { fakeApi, sessionOf } from "./fakeApi";
import { fixtureConfig, fixtureDescription } from "./fixtures";

setupDom();

const {
  AcceptInvitation,
  AuthUiProvider,
  ConfirmIdentity,
  ForgotPasswordForm,
  SignInForm,
  useAuthUi,
} = await import("../../../app/auth/embed");

let left: string[] = [];
/** The views a test rendered, unmounted after it even when it fails. */
let views: { unmount: () => void }[] = [];

/** `render`, unmounted after the test. */
function show(...args: Parameters<typeof render>) {
  const view = render(...args);
  views.push(view);
  return view;
}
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
  await act(async () => {
    for (const view of views.splice(0)) view.unmount();
  });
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

/** A host header reading `useAuthUi()`. */
function Header() {
  const auth = useAuthUi();
  return (
    <header>
      <span data-testid="status">{auth.status}</span>
      <span data-testid="who">{auth.session?.user.email ?? "nobody"}</span>
      <button
        type="button"
        onClick={() => void auth.signOut()}
      >
        Host sign out
      </button>
    </header>
  );
}

/** The text of the element with `data-testid` `id`. */
function testText(id: string): string | null {
  return document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
}

describe("a single page in the host's layout", () => {
  it("draws the sign-in form among the host's markup, with an h2, the tab's title kept, and its links on the host's hrefs", async () => {
    visit("/login?returnTo=%2Fdashboard");
    document.title = "Host app";
    const stub = api();
    const moves: [string, boolean][] = [];
    const view = show(
      <AuthUiProvider
        config={fixtureConfig()}
        fetch={(input, init) => stub.fetch(input, init)}
        hrefs={{ signUp: "/register" }}
        onNavigate={(path, { replace }) => moves.push([path, replace])}
      >
        <main>
          <h1>Welcome back</h1>
          <SignInForm />
        </main>
      </AuthUiProvider>,
    );
    await waitFor(() => expect(field("Password")).toBeTruthy());
    const heading = page().getByRole("heading", { level: 2, name: "Sign in" });
    const root = document.querySelector('[data-bun-ui="auth"]');
    expect(root?.contains(heading)).toBe(true);
    expect(root?.closest("main")?.querySelector("h1")?.textContent).toBe(
      "Welcome back",
    );
    expect(document.title).toBe("Host app");
    await act(async () => {
      fireEvent.click(page().getByRole("link", { name: "Create one" }));
    });
    expect(moves).toEqual([["/register?returnTo=%2Fdashboard", false]]);
    expect(left).toEqual([]);
    await act(async () => view.unmount());
    views = [];
    expect(document.querySelector('[data-bun-ui="auth"]')).toBeNull();
  });

  it("goes to authUi()'s own page for a link with no hrefs entry, with a page load without onNavigate", async () => {
    visit("/login");
    const stub = api();
    show(
      <AuthUiProvider
        config={fixtureConfig()}
        fetch={(input, init) => stub.fetch(input, init)}
      >
        <SignInForm />
      </AuthUiProvider>,
    );
    await waitFor(() => expect(field("Password")).toBeTruthy());
    await act(async () => {
      fireEvent.click(page().getByRole("link", { name: "Forgot password?" }));
    });
    expect(left).toEqual(["/auth/forgot-password"]);
  });

  it("signs in: the page's onSignedIn is called in place of the provider's, and useAuthUi() sees the new session", async () => {
    visit("/login");
    let signedIn = false;
    const stub = api({
      "GET /get-session": () =>
        signedIn ? sessionOf("jane@example.com") : { body: null },
      "POST /sign-in/email": () => {
        signedIn = true;
        return { body: { redirect: false, token: "t" } };
      },
      "POST /sign-out": () => {
        signedIn = false;
        return { body: { success: true } };
      },
    });
    const providerSignedIn = mock((_detail: { target: string }) => {});
    const pageSignedIn = mock((_detail: { target: string }) => {});
    show(
      <AuthUiProvider
        config={fixtureConfig()}
        fetch={(input, init) => stub.fetch(input, init)}
        onSignedIn={providerSignedIn}
      >
        <Header />
        <SignInForm onSignedIn={pageSignedIn} />
      </AuthUiProvider>,
    );
    await waitFor(() => expect(testText("status")).toBe("ready"));
    expect(testText("who")).toBe("nobody");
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
    await waitFor(() => expect(pageSignedIn.mock.calls).toHaveLength(1));
    expect(providerSignedIn.mock.calls).toHaveLength(0);
    expect(left).toEqual([]);
    await waitFor(() => expect(testText("who")).toBe("jane@example.com"));
    await act(async () => {
      fireEvent.click(page().getByRole("button", { name: "Host sign out" }));
    });
    await waitFor(() => expect(testText("who")).toBe("nobody"));
    expect(stub.bodies("POST /sign-out")).toHaveLength(1);
  });

  it("shows a skeleton while config.json loads, then a retry when it fails", async () => {
    visit("/forgot");
    let fail = true;
    const stub = api({
      "GET /auth/config.json": () =>
        fail ? { status: 503, body: {} } : { body: fixtureConfig() },
    });
    show(
      <AuthUiProvider
        configUrl="/auth/config.json"
        fetch={(input, init) => stub.fetch(input, init)}
      >
        <Header />
        <ForgotPasswordForm />
      </AuthUiProvider>,
    );
    await waitFor(() =>
      expect(
        page().getByRole("heading", {
          level: 2,
          name: "The sign-in pages couldn't load",
        }),
      ).toBeTruthy(),
    );
    expect(testText("status")).toBe("failed");
    fail = false;
    await act(async () => {
      fireEvent.click(page().getByRole("button", { name: "Try again" }));
    });
    await waitFor(() => expect(field("E-mail")).toBeTruthy());
    await waitFor(() => expect(testText("status")).toBe("ready"));
  });

  it("reads the invitation it is given", async () => {
    visit("/team/join");
    const stub = api({
      "GET /get-session": () => sessionOf("jane@example.com"),
      "GET /organization/get-invitation": () => ({
        status: 400,
        body: { code: "INVITATION_NOT_FOUND", message: "Invitation not found" },
      }),
    });
    show(
      <AuthUiProvider
        config={fixtureConfig({
          description: fixtureDescription({
            organization: { enabled: true, allowCreate: false },
          }),
        })}
        fetch={(input, init) => stub.fetch(input, init)}
      >
        <AcceptInvitation invitationId="inv-7" />
      </AuthUiProvider>,
    );
    await waitFor(() =>
      expect(
        page().getByRole("heading", {
          level: 2,
          name: "This invitation can't be used",
        }),
      ).toBeTruthy(),
    );
    expect(
      stub.calls.some(
        (call) => call.route === "GET /organization/get-invitation",
      ),
    ).toBe(true);
  });

  it("confirms it's you in place, over the host's transport, and calls onSignedIn when done", async () => {
    const stub = api({
      "GET /get-session": () => sessionOf("jane@example.com"),
      "GET /list-accounts": () => ({
        body: [{ id: "a1", providerId: "credential", accountId: "user-1" }],
      }),
      "GET /step-up/state": () => ({
        body: {
          user: { id: "user-1", email: "jane@example.com", name: "Jane Doe" },
          twoFactor: false,
          methods: [],
        },
      }),
      "POST /step-up/password": () => ({ body: { ok: true } }),
    });
    const signedIn = mock((_detail: unknown) => {});
    show(
      <AuthUiProvider
        config={fixtureConfig({ stepUp: { endpoint: "/step-up" } })}
        fetch={(input, init) => stub.fetch(input, init)}
        onSignedIn={signedIn}
      >
        <ConfirmIdentity />
      </AuthUiProvider>,
    );
    const input = await page().findByPlaceholderText("Your password");
    expect(
      page().getByRole("heading", { level: 2, name: "Confirm it's you" }),
    ).toBeTruthy();
    expect(page().getByTestId("confirm").getAttribute("data-mode")).toBe(
      "inline",
    );
    expect(page().queryByRole("button", { name: "Cancel" })).toBeNull();
    await act(async () => {
      fireEvent.change(input, { target: { value: "correct horse battery" } });
    });
    await act(async () => {
      fireEvent.click(page().getByRole("button", { name: "Continue" }));
    });
    await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
    expect(stub.bodies("POST /step-up/password")).toEqual([
      { password: "correct horse battery" },
    ]);
    expect(left).toEqual([]);
  });

  it("without a step-up handler, the same page offers to sign in again", async () => {
    const stub = api({
      "GET /get-session": () => sessionOf("jane@example.com"),
    });
    show(
      <AuthUiProvider
        config={fixtureConfig()}
        fetch={(input, init) => stub.fetch(input, init)}
      >
        <ConfirmIdentity />
      </AuthUiProvider>,
    );
    await waitFor(() =>
      expect(page().getByText("To go on, sign in again.")).toBeTruthy(),
    );
    expect(
      stub.calls.some((call) => call.route.startsWith("GET /step-up")),
    ).toBe(false);
  });

  it("refuses a page outside a provider, and hrefs it cannot use", () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      expect(() => render(<SignInForm />)).toThrow(
        "SignInForm must be used inside an <AuthUiProvider>",
      );
      expect(() =>
        render(
          <AuthUiProvider
            config={fixtureConfig()}
            hrefs={{ signup: "/register" } as never}
          />,
        ),
      ).toThrow("AuthUiProvider: hrefs.signup is not one of the pages");
      expect(() => render(<Header />)).toThrow(
        "useAuthUi must be used inside an <AuthUiProvider>",
      );
    } finally {
      console.error = quiet;
    }
  });
});
