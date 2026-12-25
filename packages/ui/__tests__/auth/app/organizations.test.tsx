/**
 * The organisations and invitation pages over a stand-in for better-auth's
 * `organization` plugin: the invitations waiting for an answer listed first
 * and accepted or declined, the active organisation marked and another made
 * active, the empty list; the invitation page signed out (sign in and come
 * back), read and accepted, declined, and one that cannot be read. Without
 * the plugin neither page exists.
 */
import type { BootResult } from "../../../app/auth/boot";
import type { FakeApi, FakeHandler } from "./fakeApi";
import {
  afterEach,
  describe,
  expect,
  it,
  onTestFinished,
  spyOn,
} from "bun:test";
import { act, fireEvent, page, setupDom, visit, waitFor } from "./dom";
import { fakeApi, sessionOf } from "./fakeApi";
import { fixtureConfig, fixtureDescription, writeShell } from "./fixtures";

setupDom();

const { boot } = await import("../../../app/auth/boot");

let started: BootResult | null = null;

afterEach(async () => {
  await act(async () => started?.root.unmount());
  started = null;
});

/** Jane's session, working in organisation `active`. */
function janeIn(active: string | null) {
  const answer = sessionOf("jane@example.com");
  const body = answer.body as { session: Record<string, unknown> };
  body.session.activeOrganizationId = active;
  return answer;
}

/** Boots at `path` with the plugin on (unless `plugin` is false). */
async function start(
  path: string,
  routes: Record<string, FakeHandler> = {},
  plugin = true,
): Promise<FakeApi> {
  const config = fixtureConfig({
    description: fixtureDescription({
      organization: { enabled: plugin, allowCreate: false },
    }),
  });
  const api = fakeApi({
    "GET /get-session": () => janeIn("org-1"),
    ...routes,
  });
  visit(path);
  writeShell(config);
  await act(async () => {
    started = boot({ client: { fetch: api.fetch } });
  });
  return api;
}

/** Presses the button named `name`. */
async function press(name: string | RegExp) {
  await act(async () => {
    fireEvent.click(page().getByRole("button", { name }));
  });
}

const ORGANIZATIONS = [
  { id: "org-1", name: "Example Ltd", slug: "example" },
  { id: "org-2", name: "Sample Co", slug: "sample" },
];

describe("the organisations page", () => {
  it("marks the active one and makes another active", async () => {
    let active = "org-1";
    const api = await start("/auth/account/organizations", {
      "GET /get-session": () => janeIn(active),
      "GET /organization/list": () => ({ body: ORGANIZATIONS }),
      "GET /organization/list-user-invitations": () => ({ body: [] }),
      "POST /organization/set-active": (body) => {
        active = (body as { organizationId: string }).organizationId;
        return { body: ORGANIZATIONS[1] };
      },
    });
    await waitFor(() => expect(page().getByText("Active")).toBeTruthy());
    expect(page().getByText("Active").parentElement!.textContent).toContain(
      "Example Ltd",
    );
    expect(
      page().queryByRole("button", { name: "Switch to Example Ltd" }),
    ).toBeNull();
    await press("Switch to Sample Co");
    await waitFor(() =>
      expect(page().getByText("Sample Co is now active.")).toBeTruthy(),
    );
    expect(api.bodies("POST /organization/set-active")).toEqual([
      { organizationId: "org-2" },
    ]);
    await waitFor(() =>
      expect(
        page().getByRole("button", { name: "Switch to Example Ltd" }),
      ).toBeTruthy(),
    );
  });

  it("lists the invitations waiting first, and accepts one", async () => {
    let joined = false;
    const api = await start("/auth/account/organizations", {
      "GET /get-session": () => janeIn(null),
      "GET /organization/list": () => ({
        body: joined ? [ORGANIZATIONS[1]] : [],
      }),
      "GET /organization/list-user-invitations": () => ({
        body: [
          {
            id: "inv-1",
            organizationName: "Sample Co",
            role: "member",
            status: joined ? "accepted" : "pending",
          },
          {
            id: "inv-0",
            organizationName: "Old Co",
            role: "admin",
            status: "rejected",
          },
        ],
      }),
      "POST /organization/accept-invitation": () => {
        joined = true;
        return { body: { invitation: {}, member: {} } };
      },
    });
    await waitFor(() =>
      expect(page().getByText("Sample Co invites you as member.")).toBeTruthy(),
    );
    expect(page().queryByText(/Old Co/)).toBeNull();
    expect(page().getByText("You're not in an organisation yet")).toBeTruthy();
    await press("Accept the invitation to Sample Co");
    await waitFor(() =>
      expect(page().getByText("You've joined Sample Co.")).toBeTruthy(),
    );
    expect(api.bodies("POST /organization/accept-invitation")).toEqual([
      { invitationId: "inv-1" },
    ]);
    await waitFor(() =>
      expect(page().queryByText("Sample Co invites you as member.")).toBeNull(),
    );
  });

  it("still lists the organisations when better-auth keeps the invitations from an unconfirmed address", async () => {
    await start("/auth/account/organizations", {
      "GET /get-session": () => janeIn("org-1"),
      "GET /organization/list": () => ({ body: ORGANIZATIONS }),
      "GET /organization/list-user-invitations": () => ({
        status: 403,
        body: {
          code: "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION",
          message:
            "Email verification required to view or list invitations for the session email",
        },
      }),
    });
    await waitFor(() =>
      expect(
        page().getByText(
          "Confirm your e-mail address to see the invitations sent to it.",
        ),
      ).toBeTruthy(),
    );
    expect(
      page().getByRole("button", { name: "Switch to Sample Co" }),
    ).toBeTruthy();
    expect(
      page().queryByText("We couldn't load your organisations."),
    ).toBeNull();
  });

  it("says a list that fails for another reason in words", async () => {
    await start("/auth/account/organizations", {
      "GET /get-session": () => janeIn("org-1"),
      "GET /organization/list": () => ({ body: ORGANIZATIONS }),
      "GET /organization/list-user-invitations": () => ({
        status: 500,
        body: { message: "Internal" },
      }),
    });
    await waitFor(() =>
      expect(
        page().getByText("We couldn't load your organisations."),
      ).toBeTruthy(),
    );
  });

  it("is not a page without the plugin", async () => {
    await start("/auth/account/organizations", {}, false);
    await waitFor(() =>
      expect(
        page().getByRole("heading", { level: 1, name: "Page not found" }),
      ).toBeTruthy(),
    );
  });
});

describe("the invitation page", () => {
  const INVITATION = {
    id: "inv-1",
    email: "jane@example.com",
    role: "member",
    organizationId: "org-2",
    inviterId: "user-9",
    status: "pending",
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    organizationName: "Sample Co",
    organizationSlug: "sample",
    inviterEmail: "sam@example.com",
  };

  it("signed out, offers to sign in and come back", async () => {
    await start("/auth/accept-invitation/inv-1", {
      "GET /get-session": () => ({ body: null }),
    });
    await waitFor(() =>
      expect(
        page().getByText(
          "Sign in to answer this invitation. You'll come back here after.",
        ),
      ).toBeTruthy(),
    );
    expect(
      page().getByRole("link", { name: "Sign in" }).getAttribute("href"),
    ).toBe("/auth/sign-in?returnTo=%2Fauth%2Faccept-invitation%2Finv-1");
  });

  it("reads the invitation and accepts it", async () => {
    const api = await start("/auth/accept-invitation/inv-1", {
      "GET /organization/get-invitation": () => ({ body: INVITATION }),
      "POST /organization/accept-invitation": () => ({
        body: { invitation: {}, member: {} },
      }),
    });
    await waitFor(() =>
      expect(
        page().getByRole("heading", { level: 1, name: "Join Sample Co" }),
      ).toBeTruthy(),
    );
    expect(
      page().getByText("sam@example.com invited you to join as member."),
    ).toBeTruthy();
    await press("Join Sample Co");
    await waitFor(() =>
      expect(
        page().getByRole("heading", {
          level: 1,
          name: "You've joined Sample Co",
        }),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /organization/accept-invitation")).toEqual([
      { invitationId: "inv-1" },
    ]);
  });

  it("declines it", async () => {
    const api = await start("/auth/accept-invitation/inv-1", {
      "GET /organization/get-invitation": () => ({ body: INVITATION }),
      "POST /organization/reject-invitation": () => ({
        body: { invitation: {}, member: null },
      }),
    });
    await waitFor(() =>
      expect(page().getByRole("button", { name: "Decline" })).toBeTruthy(),
    );
    await press("Decline");
    await waitFor(() =>
      expect(
        page().getByRole("heading", { level: 1, name: "Invitation declined" }),
      ).toBeTruthy(),
    );
    expect(api.bodies("POST /organization/reject-invitation")).toEqual([
      { invitationId: "inv-1" },
    ]);
  });

  it("asks an account whose address is not confirmed to confirm it first", async () => {
    await start("/auth/accept-invitation/inv-1", {
      "GET /organization/get-invitation": () => ({
        status: 403,
        body: {
          code: "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION",
          message: "Email verification required",
        },
      }),
    });
    await waitFor(() =>
      expect(
        page().getByRole("heading", {
          level: 1,
          name: "Confirm your e-mail address first",
        }),
      ).toBeTruthy(),
    );
  });

  it("says one that cannot be read can't be used, and logs nothing for it", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    await start("/auth/accept-invitation/inv-404", {
      "GET /organization/get-invitation": () => ({
        status: 400,
        body: { code: "INVITATION_NOT_FOUND", message: "Invitation not found" },
      }),
    });
    await waitFor(() =>
      expect(
        page().getByRole("heading", {
          level: 1,
          name: "This invitation can't be used",
        }),
      ).toBeTruthy(),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(
      "INVITATION_NOT_FOUND",
    );
  });
});
