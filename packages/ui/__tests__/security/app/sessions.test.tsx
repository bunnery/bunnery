/**
 * The Sessions screen (`/sessions`, idle-timeout plan §9.4): loading,
 * failing and read-only states, the API's own checks next to each field,
 * and every answer a save can get (`200`, `202`, `409`, `422`).
 */
import type { MockHandler, MockReply } from "./mockApi";
import { describe, expect, it } from "bun:test";
import { fireEvent, LOADED, page, setupDom, waitFor, within } from "./dom";
import { metaFixture, problem } from "./mockApi";
import { renderApp } from "./renderApp";

setupDom();

/** A stored setting. */
function view(
  overrides: Record<string, unknown> = {},
  extra: { revision?: number | null; maxIdle?: string | null } = {},
): MockReply {
  return {
    body: {
      policy: {
        enabled: false,
        timeout: "15m",
        warnBefore: "1m",
        activity: ["pointer", "keyboard", "navigation", "write"],
        onExpire: "logout",
        unlockWith: "password",
        ...overrides,
      },
      revision: extra.revision === undefined ? 3 : extra.revision,
      maxIdle: extra.maxIdle ?? null,
    },
  };
}

/** The app on `/sessions`, its API hooked (`sessions: true`) unless told otherwise. */
function renderSessions(
  routes: Record<string, MockHandler | MockReply> = {},
  hooked = true,
) {
  return renderApp({
    path: "/sessions",
    routes: {
      "GET /meta": { body: metaFixture({ sessions: hooked }) },
      "GET /session-policy": view(),
      ...routes,
    },
  });
}

/** The loaded form. */
async function loaded() {
  return await page().findByTestId("sessions-save", {}, LOADED);
}

/** Types `value` into the input `testId` and leaves it. */
function type(testId: string, value: string) {
  const input = page().getByTestId(testId);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

/** The error message under the input `testId`, if any. */
function errorOf(testId: string): string | undefined {
  const input = page().getByTestId(testId);
  const ids = (input.getAttribute("aria-describedby") ?? "").split(" ");
  const error = ids
    .map((id) => document.getElementById(id))
    .find((element) => element?.classList.contains("field-error"));
  return error?.textContent ?? undefined;
}

describe("the Sessions screen", () => {
  it("is in the nav for an operator with sessions:write, and not without", async () => {
    renderSessions();
    await loaded();
    expect(
      page().getAllByRole("link", { name: "Sessions" }).length,
    ).toBeGreaterThan(0);
  });

  it("without sessions:write, is not in the nav and the route says No access", async () => {
    renderApp({
      path: "/sessions",
      routes: {
        "GET /meta": { body: metaFixture({ sessions: true }) },
        "GET /meta/permissions": (call) => ({
          body: {
            scope: call.query.get("scope") ?? "global",
            permissions: { "analytics:read": true, "sessions:write": false },
          },
        }),
      },
    });
    await page().findByText(/No access/, {}, LOADED);
    expect(page().queryByRole("link", { name: "Sessions" })).toBeNull();
  });

  it("shows the form's shape while the setting loads, then the setting", async () => {
    let answer: (reply: MockReply) => void = () => {};
    renderSessions({
      "GET /session-policy": () =>
        new Promise<MockReply>((resolve) => {
          answer = resolve;
        }),
    });
    const skeleton = await page().findByTestId("sessions-skeleton", {}, LOADED);
    expect(skeleton.getAttribute("aria-busy")).toBe("true");
    answer(view());
    await loaded();
    expect(page().queryByTestId("sessions-skeleton")).toBeNull();
    expect(
      (page().getByTestId("sessions-timeout") as HTMLInputElement).value,
    ).toBe("15m");
    expect(
      (page().getByTestId("sessions-warn") as HTMLInputElement).value,
    ).toBe("1m");
    expect(
      (page().getByTestId("sessions-activity-scroll") as HTMLInputElement)
        .checked,
    ).toBe(false);
    expect(
      (page().getByTestId("sessions-activity-write") as HTMLInputElement)
        .checked,
    ).toBe(true);
    // Nothing to save until something changes.
    expect((await loaded()).hasAttribute("disabled")).toBe(true);
  });

  it("says what went wrong when the setting cannot be read, and Try again reads it", async () => {
    let fail = true;
    const { api } = renderSessions({
      "GET /session-policy": () => (fail ? problem(500, "internal") : view()),
    });
    await page().findByText(
      "The session setting could not be read",
      {},
      LOADED,
    );
    fail = false;
    fireEvent.click(page().getByRole("button", { name: "Retry" }));
    await loaded();
    expect(
      api.calls.filter((call) => call.path === "/session-policy").length,
    ).toBe(2);
  });

  it("checks each field as the API does, next to it, and sends nothing while one is wrong", async () => {
    const { api } = renderSessions();
    await loaded();
    type("sessions-timeout", "15");
    expect(errorOf("sessions-timeout")).toContain(
      "Write a number with its unit",
    );
    type("sessions-timeout", "30s");
    expect(errorOf("sessions-timeout")).toBe(
      "Choose from 1 minute to 24 hours.",
    );
    type("sessions-timeout", "25h");
    expect(errorOf("sessions-timeout")).toBe(
      "Choose from 1 minute to 24 hours.",
    );
    type("sessions-timeout", "");
    expect(errorOf("sessions-timeout")).toContain("Enter a duration");
    type("sessions-timeout", "10m");
    expect(errorOf("sessions-timeout"), "the timeout's error").toBeUndefined();
    type("sessions-warn", "5s");
    expect(errorOf("sessions-warn")).toBe("Warn at least 10 seconds before.");
    type("sessions-warn", "6m");
    expect(errorOf("sessions-warn")).toBe(
      "Warn at most half the timeout before: 5 minutes.",
    );
    type("sessions-warn", "5m");
    expect(errorOf("sessions-warn"), "the warning's error").toBeUndefined();
    for (const kind of ["pointer", "keyboard", "navigation", "write"])
      fireEvent.click(page().getByTestId(`sessions-activity-${kind}`));
    expect(page().getByTestId("sessions-activity").textContent).toContain(
      "Choose at least one kind of activity.",
    );
    fireEvent.click(await loaded());
    await waitFor(() =>
      expect(page().getByTestId("sessions-activity").textContent).toContain(
        "Choose at least one kind of activity.",
      ),
    );
    expect(api.calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("asks what unlocks only when the screen locks", async () => {
    renderSessions();
    await loaded();
    expect(page().queryByTestId("sessions-unlock-with")).toBeNull();
    fireEvent.click(page().getByTestId("sessions-on-expire-lock"));
    const select = page().getByTestId(
      "sessions-unlock-with",
    ) as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Password",
      "Authenticator code",
      "Password and authenticator code",
      "Authenticator code, or password without one",
    ]);
  });

  it("saves totp-or-password: the authenticator code for those who set one up, else the password", async () => {
    const { api } = renderSessions({
      "PUT /session-policy": (call) => ({
        body: {
          policy: (call.body as { policy: unknown }).policy,
          revision: 4,
          maxIdle: null,
        },
      }),
    });
    await loaded();
    fireEvent.click(page().getByTestId("sessions-enabled"));
    fireEvent.click(page().getByTestId("sessions-on-expire-lock"));
    fireEvent.change(page().getByTestId("sessions-unlock-with"), {
      target: { value: "totp-or-password" },
    });
    fireEvent.click(await loaded());
    await page().findByText("Session setting saved", {}, LOADED);
    const put = api.calls.find((call) => call.method === "PUT")!;
    expect(put.body).toMatchObject({
      policy: { onExpire: "lock", unlockWith: "totp-or-password" },
      revision: 3,
    });
    expect(
      (page().getByTestId("sessions-unlock-with") as HTMLSelectElement).value,
    ).toBe("totp-or-password");
  });

  it("saves at the revision read and shows the saved setting", async () => {
    const { api } = renderSessions({
      "PUT /session-policy": (call) => ({
        body: {
          policy: (call.body as { policy: unknown }).policy,
          revision: 4,
          maxIdle: null,
        },
      }),
    });
    await loaded();
    fireEvent.click(page().getByTestId("sessions-enabled"));
    type("sessions-timeout", "1h 30m");
    fireEvent.click(page().getByTestId("sessions-activity-scroll"));
    fireEvent.click(page().getByTestId("sessions-on-expire-lock"));
    fireEvent.change(page().getByTestId("sessions-unlock-with"), {
      target: { value: "password+totp" },
    });
    fireEvent.click(await loaded());
    await page().findByText("Session setting saved", {}, LOADED);
    const put = api.calls.find((call) => call.method === "PUT")!;
    expect(put.body).toEqual({
      policy: {
        enabled: true,
        timeout: "1h 30m",
        warnBefore: "1m",
        activity: ["pointer", "keyboard", "scroll", "navigation", "write"],
        onExpire: "lock",
        unlockWith: "password+totp",
      },
      revision: 3,
    });
    expect(put.headers.get("x-bun-security-csrf")).toBe("1");
    await waitFor(() =>
      expect(page().getByTestId("sessions-state").textContent).toContain(
        "No changes.",
      ),
    );
  });

  it("under two-person approvals, says the change waits for a second operator and links to it", async () => {
    renderSessions({
      "PUT /session-policy": { status: 202, body: { id: "ap_42" } },
    });
    await loaded();
    fireEvent.click(page().getByTestId("sessions-enabled"));
    fireEvent.click(await loaded());
    const notice = await page().findByTestId("sessions-approval", {}, LOADED);
    expect(
      within(notice)
        .getByRole("link", { name: "See the approval" })
        .getAttribute("href"),
    ).toBe("/security/approvals/ap_42");
  });

  it("someone else's save since (a 409) is shown with a reload, which reads the setting again", async () => {
    let revision = 3;
    const { api } = renderSessions({
      "GET /session-policy": () => view({}, { revision }),
      "PUT /session-policy": problem(409, "conflict"),
    });
    await loaded();
    fireEvent.click(page().getByTestId("sessions-enabled"));
    fireEvent.click(await loaded());
    const conflict = await page().findByTestId("sessions-conflict", {}, LOADED);
    revision = 4;
    fireEvent.click(within(conflict).getByRole("button", { name: "Reload" }));
    await waitFor(() =>
      expect(
        api.calls.filter(
          (call) => call.path === "/session-policy" && call.method === "GET",
        ).length,
      ).toBe(2),
    );
    await waitFor(() =>
      expect(page().queryByTestId("sessions-conflict")).toBeNull(),
    );
  });

  it("shows the API's own refusal (a 422) with its reason", async () => {
    renderSessions({
      "PUT /session-policy": problem(422, "invalid_request", {
        detail:
          'this server cannot check an unlock: set `sessions.factors` and `sessions.verify`, or choose "logout"',
      }),
    });
    await loaded();
    fireEvent.click(page().getByTestId("sessions-on-expire-lock"));
    fireEvent.click(await loaded());
    await page().findByText(/cannot check an unlock/, {}, LOADED);
    expect(page().getByText("The session setting was not saved")).toBeTruthy();
  });

  it("with a server ceiling, keeps the timeout on and refuses a longer one", async () => {
    renderSessions({
      "GET /session-policy": view({ enabled: true }, { maxIdle: "15m" }),
    });
    await loaded();
    const enabled = page().getByTestId("sessions-enabled") as HTMLInputElement;
    expect(enabled.checked).toBe(true);
    expect(enabled.disabled).toBe(true);
    type("sessions-timeout", "20m");
    expect(errorOf("sessions-timeout")).toBe("This server allows at most 15m.");
  });

  it("without the host's sessions hook, is read-only and says what the host must add", async () => {
    renderSessions({}, false);
    const notice = await page().findByTestId("sessions-no-hook", {}, LOADED);
    expect(notice.textContent).toContain("the security API a sessions option");
    expect(notice.textContent).toContain(
      "On @bunnery/auth, authSessions(auth) gives all of them.",
    );
    expect(
      (page().getByTestId("sessions-timeout") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (page().getByTestId("sessions-enabled") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(page().queryByTestId("sessions-save")).toBeNull();
  });

  it("every text field has a label and an example placeholder", async () => {
    renderSessions();
    await loaded();
    for (const [testId, label, placeholder] of [
      ["sessions-timeout", "After", "15m"],
      ["sessions-warn", "Warn this long before", "60s"],
    ] as const) {
      const input = page().getByTestId(testId) as HTMLInputElement;
      expect(input.placeholder).toBe(placeholder);
      expect(page().getByLabelText(new RegExp(`^${label}`))).toBe(input);
    }
  });
});
