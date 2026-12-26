/**
 * The kit's step-up page (#937; the security UI's `/step-up`, the sign-in
 * pages' `/confirm`), every state, over a fake step-up handler that
 * answers the HTTP contract (`GET /state`, `POST /password`, `POST /totp`,
 * problem `code`s): the wording, the placeholders, what is sent, and what is
 * posted to the opener — `{ type: "bun-security:step-up", ok }` at the
 * page's own origin, `ok: true` once confirmed, `ok: false` only when it
 * cannot be completed here — and when the window closes.
 *
 * The negative controls feed the checks a planted fault (an input without a
 * placeholder, a post to the wrong origin or twice) and require them to fail.
 */
import type { StepUpPageWindow } from "../../../app/kit/stepUp/StepUpPage";
import { describe, expect, it } from "bun:test";
import { StrictMode } from "react";
import { stepUpClient } from "../../../app/kit/stepUp/handler";
import { StepUpBody, StepUpPage } from "../../../app/kit/stepUp/StepUpPage";
import { STEP_UP_TEXT, tooManyRequests } from "../../../app/kit/stepUp/words";
import { STEP_UP_MESSAGE_TYPE } from "../../../app/kit/stepUp/message";
import {
  act,
  cleanup,
  fireEvent,
  LOADED,
  page,
  render,
  setupDom,
  waitFor,
} from "./dom";

setupDom();

/** The page's English, by key. */
const STEP_UP_WORDS = STEP_UP_TEXT.messages;

/** The page's heading. */
const STEP_UP_TITLE = STEP_UP_TEXT.messages.title;

/** The handler's base path in these tests. */
const ENDPOINT = "/api/auth-step-up";

/** The page's origin in these tests. */
const ORIGIN = "https://ops.example.test";

/** One request the page made. */
interface Sent {
  /** `METHOD /path`, the path under the endpoint. */
  route: string;
  /** The parsed JSON body, or `undefined`. */
  body: unknown;
  /** The request's headers. */
  headers: Headers;
  /** Its `credentials`. */
  credentials: RequestCredentials | undefined;
  /** Its abort signal. */
  signal: AbortSignal | undefined;
}

/** An answer: JSON with a status, a problem, a network failure, or never. */
type Reply =
  | {
      /** The status. */
      status: number;
      /** The JSON body. */
      body: unknown;
      /** Extra headers. */
      headers?: Record<string, string>;
    }
  | {
      /** The status. */
      status: number;
      /** A body that is not JSON: an error page from the app or a proxy. */
      html: string;
    }
  | "network"
  | "hang";

/** A problem answer, as the handler sends it. */
function problem(
  status: number,
  code: string,
  headers: Record<string, string> = {},
): Reply {
  return {
    status,
    body: {
      type: `urn:bun-auth:error:${code}`,
      title: code,
      status,
      code,
      detail: code,
    },
    headers: { "content-type": "application/problem+json", ...headers },
  };
}

/** A signed-in operator with two-factor on. */
const STATE = {
  user: { id: "u1", email: "alice@example.test", name: "Alice" },
  twoFactor: true,
  methods: ["totp"],
};

/** The routes' answers; a list is answered in turn, its last answer kept. */
type Routes = Record<string, Reply | Reply[]>;

/** A fake handler over `routes`, recording every request. */
function fakeHandler(routes: Routes) {
  const sent: Sent[] = [];
  /** The routes answered, in order (an aborted request is not). */
  const answered: string[] = [];
  const turns = new Map<string, number>();
  const fetchImpl = async (
    url: string,
    init: RequestInit,
  ): Promise<Response> => {
    expect(url.startsWith(`${ENDPOINT}/`)).toBe(true);
    const route = `${init.method ?? "GET"} ${url.slice(ENDPOINT.length)}`;
    sent.push({
      route,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      headers: new Headers(init.headers),
      credentials: init.credentials,
      signal: init.signal ?? undefined,
    });
    // StrictMode reads `/state` twice and aborts the first at once: an
    // aborted request takes no turn.
    await Promise.resolve();
    if (init.signal?.aborted) {
      throw new DOMException("aborted", "AbortError");
    }
    const answers = routes[route];
    if (answers === undefined) throw new Error(`no fake answer for ${route}`);
    const list = Array.isArray(answers) ? answers : [answers];
    const turn = turns.get(route) ?? 0;
    turns.set(route, turn + 1);
    answered.push(route);
    const reply = list[Math.min(turn, list.length - 1)];
    if (reply === "network") throw new TypeError("Failed to fetch");
    if (reply === "hang") {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    }
    if ("html" in reply) {
      return new Response(reply.html, {
        status: reply.status,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json", ...reply.headers },
    });
  };
  return { sent, answered, fetchImpl };
}

/** A fake window: the opener's posts and the closes. */
function fakeWindow(withOpener = true) {
  const posts: { message: unknown; targetOrigin: string }[] = [];
  let closes = 0;
  const win: StepUpPageWindow = {
    opener: withOpener
      ? {
          postMessage: (message, targetOrigin) => {
            posts.push({ message, targetOrigin });
          },
        }
      : null,
    close: () => {
      closes++;
    },
    location: { origin: ORIGIN },
  };
  return { win, posts, closes: () => closes };
}

/** Renders the page, as `boot()` does (StrictMode), over `routes`. */
function show(routes: Routes, withOpener = true) {
  const handler = fakeHandler(routes);
  const window = fakeWindow(withOpener);
  render(
    <StrictMode>
      <StepUpPage
        client={stepUpClient(ENDPOINT, handler.fetchImpl)}
        win={window.win}
      />
    </StrictMode>,
  );
  return { ...handler, ...window };
}

/**
 * Throws unless the opener was told exactly `expected` (each `ok`), every
 * time as `{ type: "bun-security:step-up", ok }` at the page's own origin.
 */
function assertPosted(
  posts: { message: unknown; targetOrigin: string }[],
  expected: boolean[],
): void {
  const wanted = expected.map((ok) => ({
    message: { type: STEP_UP_MESSAGE_TYPE, ok },
    targetOrigin: ORIGIN,
  }));
  if (JSON.stringify(posts) !== JSON.stringify(wanted)) {
    throw new Error(
      `posted ${JSON.stringify(posts)}, expected ${JSON.stringify(wanted)}`,
    );
  }
}

/** Throws unless every input on the page has a non-empty placeholder. */
function assertPlaceholders(): void {
  const bare = [...document.querySelectorAll("input")].filter(
    (input) => (input.getAttribute("placeholder") ?? "").trim() === "",
  );
  if (bare.length > 0) {
    throw new Error(
      `inputs without a placeholder: ${bare.map((input) => input.outerHTML).join(", ")}`,
    );
  }
}

/** The page's message (alert or status). */
async function message(): Promise<string> {
  return (await page().findByTestId("step-up-message", {}, LOADED)).textContent;
}

/** Types the password and continues. */
async function enterPassword(password = "correct horse"): Promise<void> {
  const input = await page().findByPlaceholderText("Your password", {}, LOADED);
  fireEvent.change(input, { target: { value: password } });
  fireEvent.click(page().getByRole("button", { name: "Continue" }));
}

/** Types the code and confirms. */
async function enterCode(code = "424242"): Promise<void> {
  const input = await page().findByPlaceholderText("123456", {}, LOADED);
  fireEvent.change(input, { target: { value: code } });
  fireEvent.click(page().getByRole("button", { name: "Confirm" }));
}

/** Waits for the page's phase. */
async function phase(kind: string): Promise<void> {
  await waitFor(() => {
    expect(page().getByTestId("step-up").getAttribute("data-phase")).toBe(kind);
  }, LOADED);
}

/** The happy path's routes: two-factor on, the password then the code. */
const HAPPY: Routes = {
  "GET /state": { status: 200, body: STATE },
  "POST /password": {
    status: 200,
    body: { next: "totp", methods: ["totp"] },
  },
  "POST /totp": { status: 200, body: { ok: true } },
};

describe("the step-up page", () => {
  it("says what it is doing while it reads who is signed in", async () => {
    show({ "GET /state": "hang" });
    expect(
      (await page().findByRole("heading", { level: 1 }, LOADED)).textContent,
    ).toBe(STEP_UP_TITLE);
    expect(page().getByRole("status").textContent).toContain(
      STEP_UP_WORDS.checking,
    );
    expect(
      page().queryAllByRole("textbox"),
      "inputs while loading",
    ).toHaveLength(0);
    // In the password step's shape (a skeleton, busy), never a bare spinner.
    const loading = page().getByRole("status");
    expect(loading.getAttribute("aria-busy")).toBe("true");
    expect(loading.classList.contains("step-up-skeleton")).toBe(true);
    expect(page().queryByTestId("step-up"), "the frame").not.toBeNull();
    expect(
      page().getByTestId("step-up").querySelector(".spinner"),
      "a spinner",
    ).toBeNull();
  });

  it("fades each step in as a new element, keeping the frame", async () => {
    show(HAPPY);
    const passwordForm = await page().findByTestId(
      "step-up-password-form",
      {},
      LOADED,
    );
    const passwordStep = passwordForm.closest(".step-up-phase");
    expect(passwordStep?.hasAttribute("data-enter")).toBe(true);
    const frame = page().getByTestId("step-up");
    await enterPassword("correct horse");
    const codeForm = await page().findByTestId("step-up-code-form", {}, LOADED);
    const codeStep = codeForm.closest(".step-up-phase");
    expect(codeStep?.hasAttribute("data-enter")).toBe(true);
    // A new element, so its fade runs again; the frame around it stays.
    expect(codeStep === passwordStep, "the same step element").toBe(false);
    expect(page().getByTestId("step-up")).toBe(frame);
  });

  it("asks for the password, names the operator, and sends it as JSON, same-origin", async () => {
    const run = show(HAPPY);
    await page().findByTestId("step-up-password-form", {}, LOADED);
    expect(page().getByTestId("step-up-password-form").textContent).toContain(
      STEP_UP_WORDS.intro,
    );
    expect(page().getByTestId("step-up-user").textContent).toBe(
      "Signed in as alice@example.test.",
    );
    assertPlaceholders();
    const input = page().getByPlaceholderText("Your password");
    expect(input.getAttribute("type")).toBe("password");
    expect(input.getAttribute("autocomplete")).toBe("current-password");
    expect(
      page().getByRole("button", { name: "Continue" }).hasAttribute("disabled"),
    ).toBe(true);
    await enterPassword("correct horse");
    await page().findByTestId("step-up-code-form", {}, LOADED);
    const password = run.sent.find((s) => s.route === "POST /password")!;
    expect(password.body).toEqual({ password: "correct horse" });
    expect(password.headers.get("content-type")).toBe("application/json");
    expect(password.credentials).toBe("same-origin");
    expect(run.sent[0].route).toBe("GET /state");
    expect(run.sent[0].credentials).toBe("same-origin");
    assertPosted(run.posts, []);
  });

  it("then the code: on success it tells the opener at its own origin, once, and closes", async () => {
    const run = show(HAPPY);
    await enterPassword();
    await page().findByTestId("step-up-code-form", {}, LOADED);
    expect(page().getByTestId("step-up-code-form").textContent).toContain(
      STEP_UP_WORDS.codePrompt,
    );
    assertPlaceholders();
    const input = page().getByPlaceholderText("123456");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    await enterCode("424 242");
    await phase("done");
    expect(await message()).toBe(STEP_UP_WORDS.confirmed);
    expect(run.sent.find((s) => s.route === "POST /totp")!.body).toEqual({
      code: "424242",
    });
    assertPosted(run.posts, [true]);
    expect(run.closes()).toBe(1);
  });

  it("a user without two-factor: the password alone confirms", async () => {
    const run = show({
      "GET /state": {
        status: 200,
        body: { ...STATE, twoFactor: false, methods: [] },
      },
      "POST /password": { status: 200, body: { ok: true } },
    });
    expect(
      (await page().findByTestId("step-up-password-form", {}, LOADED))
        .textContent,
    ).toContain(STEP_UP_WORDS.introPasswordOnly);
    await enterPassword();
    await phase("done");
    assertPosted(run.posts, [true]);
    expect(run.closes()).toBe(1);
    expect(
      run.sent.find((s) => s.route === "POST /totp"),
      "a code request",
    ).toBeUndefined();
  });

  it("opened without an opener: says so, posts nothing, closes nothing", async () => {
    const run = show(HAPPY, false);
    await enterPassword();
    await enterCode();
    await phase("done");
    expect(await message()).toBe(STEP_UP_WORDS.confirmedNoOpener);
    expect(run.closes()).toBe(0);
  });

  it("a wrong password: says so and asks again, the field cleared", async () => {
    const run = show({
      ...HAPPY,
      "POST /password": [
        problem(401, "INVALID_CREDENTIALS"),
        { status: 200, body: { next: "totp", methods: ["totp"] } },
      ],
    });
    await enterPassword("wrong");
    expect(await message()).toBe(STEP_UP_WORDS.wrongPassword);
    await phase("password");
    expect(
      page().getByPlaceholderText<HTMLInputElement>("Your password").value,
    ).toBe("");
    await enterPassword();
    await phase("code");
    assertPosted(run.posts, []);
  });

  it("a wrong code: says so and asks for the current one", async () => {
    const run = show({
      ...HAPPY,
      "POST /totp": [
        problem(401, "INVALID_CODE"),
        { status: 200, body: { ok: true } },
      ],
    });
    await enterPassword();
    await enterCode("000000");
    expect(await message()).toBe(STEP_UP_WORDS.wrongCode);
    await phase("code");
    await enterCode();
    await phase("done");
    assertPosted(run.posts, [true]);
  });

  for (const code of ["CHALLENGE_EXPIRED", "TOO_MANY_ATTEMPTS"]) {
    it(`${code}: back to the password, saying why`, async () => {
      const run = show({
        ...HAPPY,
        "POST /totp": problem(code === "CHALLENGE_EXPIRED" ? 401 : 429, code),
      });
      await enterPassword();
      await enterCode();
      await phase("password");
      expect(await message()).toBe(STEP_UP_WORDS.startAgain);
      assertPosted(run.posts, []);
    });
  }

  it("DIFFERENT_USER: back to the password, saying the confirmation was another account's", async () => {
    const run = show({
      ...HAPPY,
      "POST /totp": problem(403, "DIFFERENT_USER"),
    });
    await enterPassword();
    await enterCode();
    await phase("password");
    expect(await message()).toBe(STEP_UP_WORDS.differentUser);
    assertPosted(run.posts, []);
  });

  it("ACCOUNT_LOCKED: says the account is locked for a while", async () => {
    const run = show({
      ...HAPPY,
      "POST /totp": problem(429, "ACCOUNT_LOCKED"),
    });
    await enterPassword();
    await enterCode();
    expect(await message()).toBe(STEP_UP_WORDS.locked);
    assertPosted(run.posts, []);
    expect(run.closes()).toBe(0);
  });

  it("TOO_MANY_REQUESTS: says how long to wait, from Retry-After", async () => {
    expect(tooManyRequests(null)).toBe(
      "Too many tries. Wait a minute, then try again.",
    );
    expect(tooManyRequests(1)).toBe(
      "Too many tries. Wait 1 second, then try again.",
    );
    expect(tooManyRequests(90)).toBe(
      "Too many tries. Wait 2 minutes, then try again.",
    );
    show({
      ...HAPPY,
      "POST /password": problem(429, "TOO_MANY_REQUESTS", {
        "retry-after": "30",
      }),
    });
    await enterPassword();
    expect(await message()).toBe(
      "Too many tries. Wait 30 seconds, then try again.",
    );
    await phase("password");
  });

  it("no session at /state: says to sign in again, and tells the opener ok: false, once", async () => {
    const run = show({ "GET /state": problem(401, "UNAUTHORIZED") });
    await phase("ended");
    expect(await message()).toBe(STEP_UP_WORDS.noSession);
    assertPosted(run.posts, [false]);
    expect(run.closes()).toBe(0);
    fireEvent.click(page().getByRole("button", { name: "Close window" }));
    expect(run.closes()).toBe(1);
    assertPosted(run.posts, [false]);
  });

  it("no session at /password: the same", async () => {
    const run = show({
      ...HAPPY,
      "POST /password": problem(401, "UNAUTHORIZED"),
    });
    await enterPassword();
    await phase("ended");
    expect(await message()).toBe(STEP_UP_WORDS.noSession);
    assertPosted(run.posts, [false]);
  });

  it("SECOND_FACTOR_NOT_SET_UP: says so, and tells the opener ok: false", async () => {
    const run = show({
      ...HAPPY,
      "POST /password": problem(422, "SECOND_FACTOR_NOT_SET_UP"),
    });
    await enterPassword();
    await phase("ended");
    expect(await message()).toBe(STEP_UP_WORDS.noSecondFactor);
    assertPosted(run.posts, [false]);
  });

  it("the server unreachable, then failing with no problem body: says which, and Try again reads again", async () => {
    const run = show({
      "GET /state": [
        "network",
        { status: 500, html: "<h1>Internal Server Error</h1>" },
        { status: 200, body: STATE },
      ],
    });
    await phase("unavailable");
    expect(await message()).toBe(STEP_UP_WORDS.unreachable);
    fireEvent.click(page().getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(run.answered.filter((route) => route === "GET /state")).toEqual([
        "GET /state",
        "GET /state",
      ]);
    }, LOADED);
    await phase("unavailable");
    expect(await message()).toBe(STEP_UP_WORDS.serverError);
    fireEvent.click(page().getByRole("button", { name: "Try again" }));
    await phase("password");
    assertPosted(run.posts, []);
  });

  it("a 5xx on the password, with or without a body: a generic failure, the form kept", async () => {
    for (const reply of [
      { status: 502, html: "<html>Bad gateway</html>" },
      { status: 500, body: { message: "boom" } },
    ] satisfies Reply[]) {
      const run = show({ ...HAPPY, "POST /password": reply });
      await enterPassword();
      expect(await message()).toBe(STEP_UP_WORDS.serverError);
      await phase("password");
      assertPosted(run.posts, []);
      cleanup();
    }
  });

  it("a network failure on the code: says so, keeps the code form", async () => {
    show({ ...HAPPY, "POST /totp": "network" });
    await enterPassword();
    await enterCode();
    expect(await message()).toBe(STEP_UP_WORDS.unreachable);
    await phase("code");
  });

  it("a refusal it has no words for: names the code, plainly", async () => {
    show({ ...HAPPY, "POST /password": problem(403, "FORBIDDEN_ORIGIN") });
    await enterPassword();
    expect(await message()).toBe(
      "The server refused this confirmation (FORBIDDEN_ORIGIN). Close this window and try the change again.",
    );
  });

  it("Start again goes back to the password; Cancel closes and posts nothing", async () => {
    const run = show(HAPPY);
    await enterPassword();
    await page().findByTestId("step-up-code-form", {}, LOADED);
    fireEvent.click(page().getByRole("button", { name: "Start again" }));
    await phase("password");
    expect(page().queryByTestId("step-up-message"), "a message").toBeNull();
    fireEvent.click(page().getByRole("button", { name: "Cancel" }));
    expect(run.closes()).toBe(1);
    assertPosted(run.posts, []);
  });

  it("unmounted mid-request: the request is aborted", async () => {
    const run = show({ ...HAPPY, "POST /password": "hang" });
    await enterPassword();
    await waitFor(() => {
      expect(run.sent.some((s) => s.route === "POST /password")).toBe(true);
    }, LOADED);
    await act(async () => {
      cleanup();
    });
    const request = run.sent.find((s) => s.route === "POST /password")!;
    expect(request.signal?.aborted).toBe(true);
    assertPosted(run.posts, []);
  });
});

/** Renders the page without a frame, in place of another page, recording its callbacks. */
function showInline(routes: Routes) {
  const handler = fakeHandler(routes);
  const calls: string[] = [];
  render(
    <StrictMode>
      <StepUpBody
        client={stepUpClient(ENDPOINT, handler.fetchImpl)}
        mode={{
          kind: "inline",
          onConfirmed: () => calls.push("confirmed"),
          onLeave: () => calls.push("leave"),
          onSignedOut: () => calls.push("signed-out"),
        }}
      />
    </StrictMode>,
  );
  return { ...handler, calls };
}

/** Throws unless the in-place page called back exactly `expected`, in order. */
function assertCalled(calls: string[], expected: string[]): void {
  if (JSON.stringify(calls) !== JSON.stringify(expected)) {
    throw new Error(
      `called ${JSON.stringify(calls)}, expected ${JSON.stringify(expected)}`,
    );
  }
}

/** Waits for the frameless page's phase. */
async function bodyPhase(kind: string): Promise<void> {
  await waitFor(() => {
    expect(page().getByTestId("step-up-body").getAttribute("data-phase")).toBe(
      kind,
    );
  }, LOADED);
}

describe("the step-up page in place of another page", () => {
  it("draws no heading of its own: the frame's is the page's", async () => {
    showInline(HAPPY);
    await page().findByTestId("step-up-password-form", {}, LOADED);
    expect(page().queryAllByRole("heading")).toHaveLength(0);
  });

  it("confirmed: calls onConfirmed once, and says nothing of a window", async () => {
    const run = showInline(HAPPY);
    await enterPassword();
    await enterCode();
    await bodyPhase("done");
    assertCalled(run.calls, ["confirmed"]);
    expect(
      page().queryByTestId("step-up-message"),
      "a window's sentence",
    ).toBeNull();
  });

  it("the password alone (no two-factor): confirmed at once", async () => {
    const run = showInline({
      "GET /state": {
        status: 200,
        body: { ...STATE, twoFactor: false, methods: [] },
      },
      "POST /password": { status: 200, body: { ok: true } },
    });
    await enterPassword();
    await bodyPhase("done");
    assertCalled(run.calls, ["confirmed"]);
  });

  it('"Go back" calls onLeave, in every form', async () => {
    const run = showInline(HAPPY);
    await page().findByTestId("step-up-password-form", {}, LOADED);
    expect(page().queryByRole("button", { name: "Cancel" })).toBeNull();
    fireEvent.click(page().getByRole("button", { name: "Go back" }));
    await enterPassword();
    await page().findByTestId("step-up-code-form", {}, LOADED);
    fireEvent.click(page().getByRole("button", { name: "Go back" }));
    assertCalled(run.calls, ["leave", "leave"]);
  });

  it("nobody signed in: calls onSignedOut, once", async () => {
    const run = showInline({ "GET /state": problem(401, "UNAUTHORIZED") });
    await bodyPhase("ended");
    assertCalled(run.calls, ["signed-out"]);
    expect(await message()).toBe(STEP_UP_WORDS.noSessionInline);
  });

  it("signed out between the password and the code: onSignedOut", async () => {
    const run = showInline({
      ...HAPPY,
      "POST /totp": problem(401, "UNAUTHORIZED"),
    });
    await enterPassword();
    await enterCode();
    await bodyPhase("ended");
    assertCalled(run.calls, ["signed-out"]);
  });

  it("no second factor: says so, and offers to go back", async () => {
    const run = showInline({
      ...HAPPY,
      "POST /password": problem(422, "SECOND_FACTOR_NOT_SET_UP"),
    });
    await enterPassword();
    expect(await message()).toBe(STEP_UP_WORDS.noSecondFactor);
    expect(page().queryByRole("button", { name: "Close window" })).toBeNull();
    fireEvent.click(page().getByRole("button", { name: "Go back" }));
    assertCalled(run.calls, ["leave"]);
  });

  it("a wrong password stays on the form and calls nothing", async () => {
    const run = showInline({
      ...HAPPY,
      "POST /password": problem(401, "INVALID_CREDENTIALS"),
    });
    await enterPassword();
    expect(await message()).toBe(STEP_UP_WORDS.wrongPassword);
    assertCalled(run.calls, []);
  });
});

describe("negative controls: the checks catch a planted fault", () => {
  it("an input without a placeholder", () => {
    render(<input aria-label="planted" />);
    expect(() => assertPlaceholders()).toThrow(/without a placeholder/);
  });

  it("a post to another origin, to every origin, or a second post", () => {
    const at = (targetOrigin: string, ok = true) => ({
      message: { type: STEP_UP_MESSAGE_TYPE, ok },
      targetOrigin,
    });
    expect(() => assertPosted([at("*")], [true])).toThrow(/posted/);
    expect(() => assertPosted([at("https://evil.example")], [true])).toThrow(
      /posted/,
    );
    expect(() => assertPosted([at(ORIGIN), at(ORIGIN)], [true])).toThrow(
      /posted/,
    );
    expect(() => assertPosted([at(ORIGIN, false)], [true])).toThrow(/posted/);
    expect(() => assertPosted([], [true])).toThrow(/posted/);
    assertPosted([at(ORIGIN)], [true]);
  });

  it("an in-place page that called back twice, or the wrong way", () => {
    expect(() =>
      assertCalled(["confirmed", "confirmed"], ["confirmed"]),
    ).toThrow(/called/);
    expect(() => assertCalled(["leave"], ["confirmed"])).toThrow(/called/);
    expect(() => assertCalled([], ["signed-out"])).toThrow(/called/);
    assertCalled(["confirmed"], ["confirmed"]);
  });
});
