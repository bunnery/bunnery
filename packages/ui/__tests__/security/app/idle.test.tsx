/**
 * The idle timeout wired into the security app (idle-timeout plan §9,
 * PR-IT5): the kit's guard around the app, over the API's session routes.
 *
 * - With no idle timeout, or an API without the routes, the app shows and
 *   nothing is tracked.
 * - A call the API refuses with `401 session_locked` locks the page: it
 *   leaves the document, the lock says who is signed in, nothing polls
 *   (the client holds every call), and the sign-in redirect is not used;
 *   unlocking puts it back and reads it afresh.
 * - `401 session_expired` signs out: `POST /session/end`, then the host's
 *   redirect, once; the screen says how long the timeout was, or that the
 *   person signed out themselves.
 * - Opening another screen reports `navigation`; the query changing on the
 *   same screen reports `read`.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { UnauthorizedRedirect } from "@bunnery/ui/docs/embed/unauthorized";
import type { IdleTracker } from "../../../app/kit/idle/tracker";
import type { MockApi, MockHandler, MockReply } from "./mockApi";
import type { SecurityUiConfig } from "../../../lib/security/browser/config.ts";
import { describe, expect, it } from "bun:test";
import { IdleContext } from "../../../app/kit/idle/context";
import { I18nProvider } from "../../../app/kit/i18n/provider";
import { createSecurityClient } from "../../../app/security/api/client";
import { App } from "../../../app/security/App";
import { LiveOptionsContext } from "../../../app/security/live/context";
import { AppProviders } from "../../../app/security/providers";
import { createQueryClient } from "../../../app/security/queryClient";
import { RouterProvider } from "../../../app/security/router";
import { useNavigate } from "../../../app/security/routing";
import { LOCALE_STORAGE_KEY } from "../../../app/security/theme";
import { breakGlassStore } from "../../../app/security/session/breakGlass";
import { IdleActivityReporter } from "../../../app/security/session/SecurityIdle";
import {
  act,
  fireEvent,
  LOADED,
  page,
  render,
  setupDom,
  visit,
  waitFor,
} from "./dom";
import { securityConfig } from "./config";
import { defaultRoutes, mockApi, problem } from "./mockApi";

setupDom();

/** An idle session's answer: `remainingMs` left of a 15-minute timeout (`timeoutMs` in `overrides` for another). */
function idle(
  remainingMs: number,
  overrides: Record<string, unknown> = {},
): MockReply {
  return {
    body: {
      operatorId: "op",
      idle: {
        state: "active",
        timeoutMs: 900_000,
        remainingMs,
        warnBeforeMs: 60_000,
        activity: ["pointer", "keyboard", "navigation", "read", "write"],
        onExpire: "logout",
        unlockWith: "password",
        ...overrides,
      },
    },
  };
}

/** An `UnauthorizedRedirect` that records what it is told. */
function recordingRedirect() {
  const reports: number[] = [];
  const errors: unknown[] = [];
  const redirect: UnauthorizedRedirect = {
    enabled: true,
    get redirected() {
      return reports.length > 0;
    },
    report: (status) => {
      reports.push(status);
      return true;
    },
    reportError: (error) => {
      errors.push(error);
      return false;
    },
    probe: () => Promise.resolve(false),
  };
  return { redirect, reports, errors };
}

/** Renders the app as `boot()` does, with a recording redirect. */
function renderIdleApp(
  routes: Record<string, MockHandler | MockReply>,
  path = "/",
  overrides: Partial<SecurityUiConfig> = {},
  languages = false,
): {
  api: MockApi;
  queryClient: QueryClient;
  reports: number[];
  errors: unknown[];
} {
  const config = securityConfig(overrides);
  const api = mockApi(config.apiBase, { ...defaultRoutes(), ...routes });
  const client = createSecurityClient(
    config,
    breakGlassStore(window.sessionStorage),
    { fetch: api.fetch },
  );
  const queryClient = createQueryClient({ retry: false });
  const { redirect, reports, errors } = recordingRedirect();
  visit(`${config.basePath}${path}`);
  const app = (
    <LiveOptionsContext value={{ disabled: true }}>
      <AppProviders
        config={config}
        client={client}
        queryClient={queryClient}
        unauthorized={redirect}
      >
        <App />
      </AppProviders>
    </LiveOptionsContext>
  );
  render(
    languages ? (
      <I18nProvider
        config={config.i18n}
        storageKey={LOCALE_STORAGE_KEY}
      >
        {app}
      </I18nProvider>
    ) : (
      app
    ),
  );
  return { api, queryClient, reports, errors };
}

/** How many calls of `method path` the API has had. */
function count(api: MockApi, method: string, path: string): number {
  return api.calls.filter(
    (call) => call.method === method && call.path === path,
  ).length;
}

describe("the security app's idle timeout", () => {
  it("with none set, shows the app and tracks nothing", async () => {
    const { api } = renderIdleApp({});
    await page().findByTestId("operator-badge", {}, LOADED);
    expect(count(api, "GET", "/session")).toBe(1);
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(document.body, { key: "a" });
    await act(async () => {
      await Bun.sleep(20);
    });
    expect(count(api, "POST", "/session/activity")).toBe(0);
    expect((page().getByTestId("idle-warning") as HTMLDialogElement).open).toBe(
      false,
    );
  });

  it("on an API without the session routes (a 404), shows the app", async () => {
    const { api } = renderIdleApp({
      "GET /session": problem(404, "not_found"),
    });
    await page().findByTestId("operator-badge", {}, LOADED);
    expect(count(api, "GET", "/session")).toBe(1);
  });

  it("locks on a 401 session_locked: the page leaves, nothing polls, the redirect is not used; unlocking puts it back and reads it afresh", async () => {
    let locked = false;
    const { api, queryClient, reports, errors } = renderIdleApp(
      {
        "GET /session": () =>
          locked
            ? idle(0, { state: "locked", onExpire: "lock" })
            : idle(600_000),
        "GET /bans": () =>
          locked ? problem(401, "session_locked") : { body: { items: [] } },
        "POST /session/unlock": (call) => {
          if ((call.body as { password?: string }).password !== "right")
            return problem(422, "unlock_failed", { attemptsLeft: 4 });
          locked = false;
          return idle(600_000);
        },
      },
      "/bans",
    );
    await page().findByTestId("operator-badge", {}, LOADED);
    const stage = page().getByTestId("idle-stage");
    locked = true;
    // Not awaited: once covered, the client holds the rest of the refetch.
    await act(async () => {
      void queryClient.invalidateQueries();
    });
    const lock = await page().findByTestId("idle-lock", {}, LOADED);
    expect(lock.textContent).toContain("Signed in as Operator (op)");
    expect(stage.isConnected).toBe(false);
    expect(page().queryByTestId("operator-badge")).toBeNull();
    expect(document.title).toBe("Security is locked");
    // The refusal went to the guard, not the sign-in redirect.
    expect(reports).toEqual([]);
    expect(
      errors.some(
        (error) => (error as { code?: string }).code === "session_locked",
      ),
    ).toBe(false);
    // Nothing reaches the API but the session's own calls.
    const before = api.calls.length;
    await act(async () => {
      void queryClient.invalidateQueries();
      await Bun.sleep(30);
    });
    expect(api.calls.slice(before).map((call) => call.path)).toEqual([]);

    // A wrong password, then the right one.
    fireEvent.change(page().getByLabelText(/Password/), {
      target: { value: "wrong" },
    });
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await waitFor(() =>
      expect(page().getByTestId("idle-lock-failure").textContent).toContain(
        "4",
      ),
    );
    fireEvent.change(page().getByLabelText(/Password/), {
      target: { value: "right" },
    });
    const bansBefore = count(api, "GET", "/bans");
    fireEvent.click(page().getByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(stage.isConnected).toBe(true));
    await page().findByTestId("operator-badge", {}, LOADED);
    // Read afresh once uncovered.
    await waitFor(() =>
      expect(count(api, "GET", "/bans")).toBeGreaterThan(bansBefore),
    );
    expect(document.title).not.toBe("Security is locked");
  });

  it("idleText: the host's wording replaces the lock's heading and the tab's title, {app} filled", async () => {
    let locked = false;
    const { queryClient } = renderIdleApp(
      {
        "GET /session": () =>
          locked
            ? idle(0, { state: "locked", onExpire: "lock" })
            : idle(600_000),
        "GET /bans": () =>
          locked ? problem(401, "session_locked") : { body: { items: [] } },
      },
      "/bans",
      {
        idleText: {
          lockTitle: "{app} is on hold",
          coveredTitle: "{app}: paused",
        },
      },
    );
    await page().findByTestId("operator-badge", {}, LOADED);
    locked = true;
    await act(async () => {
      void queryClient.invalidateQueries();
    });
    const lock = await page().findByTestId("idle-lock", {}, LOADED);
    expect(lock.querySelector("h1")?.textContent).toBe("Security is on hold");
    expect(document.title).toBe("Security: paused");
    // The defaults are gone, not shown beside it.
    expect(lock.textContent).not.toContain("is locked");
  });

  it("idleText: {duration} in the signed-out sentence is the timeout in words", async () => {
    let expired = false;
    const { api, queryClient } = renderIdleApp(
      {
        "GET /session": () => idle(600_000),
        "POST /session/activity": idle(900_000 - 1_234),
        "POST /session/end": { status: 204 },
        "GET /bans": () =>
          expired ? problem(401, "session_expired") : { body: { items: [] } },
      },
      "/bans",
      { idleText: { signedOut: "Away {duration}, so {app} signed you out." } },
    );
    await page().findByTestId("operator-badge", {}, LOADED);
    fireEvent.pointerDown(document.body);
    await waitFor(() =>
      expect(count(api, "POST", "/session/activity")).toBe(1),
    );
    expired = true;
    await act(async () => {
      void queryClient.invalidateQueries();
    });
    const out = await page().findByTestId("idle-signed-out", {}, LOADED);
    await waitFor(() =>
      expect(out.textContent).toContain(
        "Away 15 minutes, so Security signed you out.",
      ),
    );
    expect(out.textContent).not.toContain("without activity");
  });

  for (const [how, messages, sentence] of [
    [
      "messages' {app} and {duration}, idleText's sentence moved word for word",
      { "kit.idle.signedOut": "Away {duration}, so {app} signed you out." },
      "Away 20 minutes, so Security signed you out.",
    ],
    [
      "negative control: without messages, the English default, the app named",
      {},
      "Security signed you out after 20 minutes without activity. Sign in again to carry on.",
    ],
  ] as const)
    it(`${how}: the signed-out sentence`, async () => {
      let expired = false;
      const { queryClient } = renderIdleApp(
        {
          "GET /session": () => idle(420_000, { timeoutMs: 1_200_000 }),
          "POST /session/end": { status: 204 },
          "GET /bans": () =>
            expired ? problem(401, "session_expired") : { body: { items: [] } },
        },
        "/bans",
        {
          i18n: {
            option: "en",
            locale: "en",
            dir: "ltr",
            fallbackLocale: "en",
            locales: ["en"],
            messages: { en: messages },
            messagesPath: "/security/i18n",
          },
        },
        true,
      );
      await page().findByTestId("operator-badge", {}, LOADED);
      expired = true;
      await act(async () => {
        void queryClient.invalidateQueries();
      });
      const out = await page().findByTestId("idle-signed-out", {}, LOADED);
      await waitFor(() => expect(out.textContent).toContain(sentence));
      if (Object.keys(messages).length === 0) {
        expect(out.textContent).not.toContain("so Security signed you out");
      }
    });

  for (const [how, idleText, sentence] of [
    [
      "the default sentence",
      undefined,
      "Security signed you out after 20 minutes without activity.",
    ],
    [
      "idleText's {duration}",
      { signedOut: "Away {duration}." },
      "Away 20 minutes.",
    ],
  ] as const)
    it(`${how}: the timeout's length is the session answer's timeoutMs, with no report and not what is left`, async () => {
      let expired = false;
      const { api, queryClient } = renderIdleApp(
        {
          // 7 minutes left of 20: only timeoutMs says 20.
          "GET /session": () => idle(420_000, { timeoutMs: 1_200_000 }),
          "POST /session/end": { status: 204 },
          "GET /bans": () =>
            expired ? problem(401, "session_expired") : { body: { items: [] } },
        },
        "/bans",
        idleText === undefined ? {} : { idleText },
      );
      await page().findByTestId("operator-badge", {}, LOADED);
      expired = true;
      await act(async () => {
        void queryClient.invalidateQueries();
      });
      const out = await page().findByTestId("idle-signed-out", {}, LOADED);
      await waitFor(() => expect(out.textContent).toContain(sentence));
      // Nothing was reported: the length came from GET /session alone.
      expect(count(api, "POST", "/session/activity")).toBe(0);
    });

  it("signs out on a 401 session_expired: ends the session, then uses the host's redirect once, and says how long the timeout was", async () => {
    let expired = false;
    const { api, queryClient, reports, errors } = renderIdleApp(
      {
        "GET /session": () => idle(600_000),
        "POST /session/activity": idle(900_000 - 1_234),
        "POST /session/end": { status: 204 },
        "GET /bans": () =>
          expired ? problem(401, "session_expired") : { body: { items: [] } },
      },
      "/bans",
    );
    await page().findByTestId("operator-badge", {}, LOADED);
    fireEvent.pointerDown(document.body);
    await waitFor(() =>
      expect(count(api, "POST", "/session/activity")).toBe(1),
    );
    expired = true;
    // Not awaited: once covered, the client holds the rest of the refetch.
    await act(async () => {
      void queryClient.invalidateQueries();
    });
    const out = await page().findByTestId("idle-signed-out", {}, LOADED);
    await waitFor(() =>
      expect(out.textContent).toContain(
        "Security signed you out after 15 minutes without activity.",
      ),
    );
    expect(count(api, "POST", "/session/end")).toBe(1);
    expect(reports).toEqual([401]);
    expect(
      errors.some(
        (error) => (error as { code?: string }).code === "session_expired",
      ),
    ).toBe(false);
  });

  it("Sign out now: the signed-out screen does not blame inactivity", async () => {
    const { api } = renderIdleApp({
      // Inside the warning window from the first answer.
      "GET /session": idle(45_000),
      "POST /session/end": { status: 204 },
    });
    await page().findByTestId("idle-warning");
    fireEvent.click(
      page().getByRole("button", { name: "Sign out now", hidden: true }),
    );
    const out = await page().findByTestId("idle-signed-out", {}, LOADED);
    await waitFor(() => expect(out.textContent).toContain("You signed out."));
    expect(out.textContent).not.toContain("without activity");
    expect(count(api, "POST", "/session/end")).toBe(1);
  });

  it("opening another screen reports navigation", async () => {
    const { api } = renderIdleApp({
      "GET /session": idle(600_000, { activity: ["navigation"] }),
      "POST /session/activity": idle(900_000),
    });
    await page().findByTestId("operator-badge", {}, LOADED);
    fireEvent.click(page().getAllByRole("link", { name: "Bans" })[0]!);
    await waitFor(() =>
      expect(count(api, "POST", "/session/activity")).toBe(1),
    );
    const report = api.calls.find((call) => call.path === "/session/activity")!;
    expect(report.body).toEqual({ kinds: ["navigation"] });
    expect(report.headers.get("x-bun-security-csrf")).toBe("1");
  });
});

describe("IdleActivityReporter", () => {
  /** Moves the router from inside it. */
  function Mover({ onReady }: { onReady: (go: (to: string) => void) => void }) {
    const navigate = useNavigate();
    onReady(navigate);
    return null;
  }

  it("reports navigation for another screen, read for a new query on the same screen, and nothing for the first location", async () => {
    const reported: string[] = [];
    const tracker = {
      report: (kind: string) => reported.push(kind),
    } as unknown as IdleTracker;
    let go: (to: string) => void = () => {};
    visit("/security/bans");
    render(
      <IdleContext value={tracker}>
        <RouterProvider basePath="/security">
          <IdleActivityReporter />
          <Mover
            onReady={(navigate) => {
              go = navigate;
            }}
          />
        </RouterProvider>
      </IdleContext>,
    );
    expect(reported).toEqual([]);
    await act(async () => go("/bans?page=abc"));
    expect(reported).toEqual(["read"]);
    await act(async () => go("/events"));
    expect(reported).toEqual(["read", "navigation"]);
    await act(async () => go("/events"));
    expect(reported).toEqual(["read", "navigation"]);
  });
});
