/**
 * CAPTCHAs on the pages, over a stand-in for better-auth and stand-ins for
 * the providers' scripts (their globals, so nothing is fetched): the
 * plugin's widget drawn above the button when a request to its endpoints
 * is sent and its token sent with it, never with another request; a
 * defence's refusal answered once with its widget's token; and the
 * refusals' codes in words.
 */
import type { BootResult } from "../../../app/auth/boot";
import type { FakeHandler } from "./fakeApi";
import type { CaptchaProblem } from "@bunnery/security/challenge/browser";
import type {
  AuthUiCaptcha,
  AuthUiConfig,
} from "../../../lib/auth/browser/config";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { act, fireEvent, page, setupDom, visit, waitFor } from "./dom";
import { fakeApi } from "./fakeApi";
import { fixtureConfig, writeShell } from "./fixtures";

setupDom();

const { boot } = await import("../../../app/auth/boot");
const { needsToken } = await import("../../../app/auth/captcha/run");

/** A provider's widget API as its script defines it, recording what it was asked. */
interface FakeProvider {
  render: (element: HTMLElement, params: Record<string, unknown>) => string;
  reset: (id?: unknown) => void;
  remove: (id?: unknown) => void;
  /** The parameters of each widget drawn. */
  drawn: Record<string, unknown>[];
  /** How many times a widget was reset and removed. */
  resets: number;
  removes: number;
  /** Solves the last widget drawn with `token`. */
  solve: (token: string) => void;
}

/** A stand-in for Turnstile's or hCaptcha's `render`/`reset`/`remove`. */
function fakeProvider(): FakeProvider {
  const provider: FakeProvider = {
    drawn: [],
    resets: 0,
    removes: 0,
    render: (element, params) => {
      provider.drawn.push(params);
      const frame = element.ownerDocument.createElement("iframe");
      frame.title = "Widget";
      element.append(frame);
      return `widget-${provider.drawn.length}`;
    },
    reset: () => {
      provider.resets += 1;
    },
    remove: () => {
      provider.removes += 1;
    },
    solve: (token) => {
      const params = provider.drawn.at(-1);
      (params?.callback as (token: string) => void)(token);
    },
  };
  return provider;
}

/** The plugin's Turnstile, as `authUi()` resolves it. */
const TURNSTILE: AuthUiCaptcha = {
  widget: {
    provider: "turnstile",
    field: "cf-turnstile-response",
    action: "sign_in",
    data: { siteKey: "1x00000000000000000000AA" },
  },
  endpoints: ["/sign-in/email"],
  hosts: { script: [], frame: [], connect: [] },
};

let started: BootResult | null = null;
let headers: { route: string; headers: Headers }[] = [];
const globals = globalThis as Record<string, unknown>;
/** `location.assign`, which a sign-in calls to go on. */
let assign = mock((_url: string) => {});

beforeEach(() => {
  headers = [];
  assign = mock((_url: string) => {});
  Object.defineProperty(window.location, "assign", {
    configurable: true,
    value: assign,
  });
});

afterEach(async () => {
  await act(async () => started?.root.unmount());
  started = null;
  delete globals.turnstile;
  delete globals.hcaptcha;
});

/** Boots the sign-in page over `config`, with better-auth answering `routes`, recording each call's headers. */
async function start(
  routes: Record<string, FakeHandler>,
  config: AuthUiConfig,
): Promise<ReturnType<typeof fakeApi>> {
  const api = fakeApi({
    "GET /get-session": () => ({ body: null }),
    ...routes,
  });
  const recording = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    headers.push({
      route: `${request.method} ${new URL(request.url).pathname.replace("/api/auth", "")}`,
      headers: request.headers,
    });
    return api.fetch(request);
  }) as typeof fetch;
  visit("/auth/sign-in");
  writeShell(config);
  await act(async () => {
    started = boot({ client: { fetch: recording } });
  });
  return api;
}

/** Fills the sign-in form and presses its button. */
async function signIn(): Promise<void> {
  await waitFor(() => page().getByLabelText(/^E-mail/));
  fireEvent.change(page().getByLabelText(/^E-mail/), {
    target: { value: "jane@example.com" },
  });
  fireEvent.change(page().getByLabelText(/^Password/), {
    target: { value: "secret-password" },
  });
  await act(async () => {
    fireEvent.click(page().getByRole("button", { name: "Sign in" }));
  });
}

/** The headers of the calls to `route`. */
function sent(route: string): Headers[] {
  return headers
    .filter((call) => call.route === route)
    .map((call) => call.headers);
}

describe("CAPTCHAs on the sign-in pages", () => {
  it("matches better-auth's endpoints as its plugin does", () => {
    const base = "/api/auth";
    expect(
      needsToken("http://localhost/api/auth/sign-in/email", base, [
        "/sign-in/email",
      ]),
    ).toBe(true);
    expect(
      needsToken("http://localhost/api/auth/sign-in/email/", base, [
        "/sign-in/email",
      ]),
    ).toBe(true);
    expect(
      needsToken("http://localhost/api/auth/sign-in/social", base, [
        "/sign-in/email",
      ]),
    ).toBe(false);
    expect(
      needsToken("http://localhost/api/auth/sign-in/magic-link", base, [
        "/sign-in/*",
      ]),
    ).toBe(true);
    expect(
      needsToken("http://localhost/api/auth/sign-in/a/b", base, ["/sign-in/*"]),
    ).toBe(false);
    expect(
      needsToken("http://localhost/api/auth/sign-in/a/b", base, [
        "/sign-in/**",
      ]),
    ).toBe(true);
    expect(
      needsToken(
        "https://auth.example.com/v1/sign-up/email",
        "https://auth.example.com/v1",
        ["/sign-up/email"],
      ),
    ).toBe(true);
  });

  it("draws the plugin's widget above the button when the form is sent, and sends its token with that request alone", async () => {
    const turnstile = fakeProvider();
    globals.turnstile = turnstile;
    const api = await start(
      {
        "POST /sign-in/email": () => ({
          body: { redirect: false, token: "t" },
        }),
      },
      fixtureConfig({ captcha: TURNSTILE }),
    );
    const group = page().getByRole("group", {
      name: "Check that you're a person",
    });
    // Nothing is drawn before a request needs it.
    expect(group.querySelector("iframe")).toBeNull();
    await signIn();
    await waitFor(() => expect(turnstile.drawn).toHaveLength(1));
    expect(turnstile.drawn[0]).toMatchObject({
      sitekey: "1x00000000000000000000AA",
      action: "sign_in",
    });
    expect(group.querySelector("iframe")).not.toBeNull();
    expect(page().getByRole("status").textContent).toBe(
      "Complete the check below to continue.",
    );
    // Nothing is sent until the person completes it.
    expect(api.bodies("POST /sign-in/email")).toHaveLength(0);
    await act(async () => turnstile.solve("token-1"));
    await waitFor(() =>
      expect(api.bodies("POST /sign-in/email")).toHaveLength(1),
    );
    expect(sent("POST /sign-in/email")[0]?.get("x-captcha-response")).toBe(
      "token-1",
    );
    expect(
      page().queryByText("Complete the check below to continue."),
    ).toBeNull();
    // A token is good once: the widget asks for a new one.
    await waitFor(() => expect(turnstile.resets).toBe(1));
    for (const other of sent("GET /get-session")) {
      expect(other.get("x-captcha-response")).toBeNull();
    }
  });

  it("answers a defence's CAPTCHA refusal once, with the widget it offers, and sends the form again", async () => {
    const hcaptcha = fakeProvider();
    globals.hcaptcha = hcaptcha;
    let refused = 0;
    const api = await start(
      {
        "POST /sign-in/email": () => {
          if (refused++ > 0) return { body: { redirect: false, token: "t" } };
          return {
            status: 403,
            headers: { "content-type": "application/problem+json" },
            body: {
              type: "about:blank",
              title: "Forbidden",
              status: 403,
              code: "captcha_required",
              captcha: {
                providers: [
                  {
                    provider: "hc",
                    field: "h-captcha-response",
                    data: { siteKey: "hk" },
                  },
                ],
                header: "x-captcha-response",
              },
            },
          };
        },
      },
      fixtureConfig(),
    );
    await signIn();
    await waitFor(() => expect(hcaptcha.drawn).toHaveLength(1));
    expect(hcaptcha.drawn[0]).toMatchObject({ sitekey: "hk" });
    await act(async () => hcaptcha.solve("hc-token"));
    await waitFor(() =>
      expect(api.bodies("POST /sign-in/email")).toHaveLength(2),
    );
    const [first, retry] = sent("POST /sign-in/email");
    expect(first?.get("x-captcha-response")).toBeNull();
    expect(retry?.get("x-captcha-response")).toBe("hc-token");
    expect(retry?.get("x-captcha-provider")).toBe("hc");
    // The same body, sent again.
    expect(api.bodies("POST /sign-in/email")[1]).toEqual(
      api.bodies("POST /sign-in/email")[0],
    );
    // The widget is taken off once its token is used.
    await waitFor(() => expect(hcaptcha.removes).toBe(1));
    expect(assign).toHaveBeenCalled();
  });

  it("sends again only once: a second refusal is shown in words", async () => {
    const hcaptcha = fakeProvider();
    globals.hcaptcha = hcaptcha;
    const api = await start(
      {
        "POST /sign-in/email": () => ({
          status: 403,
          headers: { "content-type": "application/problem+json" },
          body: {
            type: "about:blank",
            title: "Forbidden",
            status: 403,
            code: "captcha_failed",
            captcha: {
              providers: [
                {
                  provider: "hc",
                  field: "h-captcha-response",
                  data: { siteKey: "hk" },
                },
              ],
            },
          },
        }),
      },
      fixtureConfig(),
    );
    await signIn();
    await waitFor(() => expect(hcaptcha.drawn).toHaveLength(1));
    await act(async () => hcaptcha.solve("hc-token"));
    await waitFor(() =>
      expect(page().getByRole("alert").textContent).toContain(
        "Complete the check that you're a person, then try again.",
      ),
    );
    expect(api.bodies("POST /sign-in/email")).toHaveLength(2);
  });

  it("words better-auth's own CAPTCHA codes", async () => {
    for (const code of ["MISSING_RESPONSE", "VERIFICATION_FAILED"]) {
      await start(
        {
          "POST /sign-in/email": () => ({
            status: code === "MISSING_RESPONSE" ? 400 : 403,
            body: { code, message: "Captcha" },
          }),
        },
        fixtureConfig(),
      );
      await signIn();
      await waitFor(() =>
        expect(page().getByRole("alert").textContent).toContain(
          "Complete the check that you're a person, then try again.",
        ),
      );
      await act(async () => started?.root.unmount());
      started = null;
    }
  });

  it("hands any other 403 back at once, without loading what reads a CAPTCHA refusal", async () => {
    const { createCaptchaGate } =
      await import("../../../app/auth/captcha/gate");
    let readers = 0;
    const refusal = (body: object) =>
      new Response(JSON.stringify(body), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    let next = refusal({
      code: "EMAIL_NOT_VERIFIED",
      message: "Email not verified",
    });
    const gate = createCaptchaGate(
      fixtureConfig(),
      {
        loader: async () => undefined,
        problem: async () => {
          readers += 1;
          return (_body: unknown): _body is CaptchaProblem => false;
        },
      },
      async () => next,
    );
    const send = () =>
      gate.fetch(
        new Request("http://localhost/api/auth/sign-in/email", {
          method: "POST",
          body: "{}",
        }),
      );
    const response = await send();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "EMAIL_NOT_VERIFIED",
      message: "Email not verified",
    });
    expect(readers, "the CAPTCHA refusal reader, for EMAIL_NOT_VERIFIED").toBe(
      0,
    );
    next = refusal({ code: "captcha_required", message: "Prove it" });
    expect((await send()).status).toBe(403);
    expect(readers, "the CAPTCHA refusal reader, for captcha_required").toBe(1);
  });
});
