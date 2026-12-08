/**
 * Step-up (the user's decision 5): a `401 step_up_required` opens the
 * `stepUpUrl` popup; the host's `{ type: "bun-security:step-up", ok: true }`
 * from the popup's origin retries the action once. A popup blocked, closed
 * early or answering `ok: false` is a prompt the notice shows (open it
 * again, or cancel), and a cancelled step-up fails with an error naming no
 * URL; with no notice watching it fails at once. Over the real client and a
 * fake API and window, with no DOM (the notice's own test renders it).
 */
import { afterEach, describe, expect, it } from "bun:test";
import { createSecurityClient, dataOf } from "../../../app/security/api/client";
import { ApiError } from "../../../app/security/api/errors";
import { breakGlassStore } from "../../../app/security/session/breakGlass";
import {
  awaitStepUp,
  STEP_UP_MESSAGE_TYPE,
  stepUpPrompt,
  watchStepUp,
  withStepUp,
} from "../../../app/security/stepUp";
import { mockApi, problem } from "./mockApi";
import { expectAbsent, expectUndefined } from "../../harness/assert";
import { securityConfig } from "./config";
import { fakeWindow, ORIGIN } from "./stepUpWindow";

/** The ban the fake action places. */
const BAN = { scope: "global", ip: "203.0.113.9", reason: "abuse" };

/** An API whose `POST /bans` wants a step-up until `markStepped` (or always, with `always`). */
function stepUpApi(options: { always?: boolean } = {}) {
  let stepped = false;
  const api = mockApi("/security/api", {
    "POST /bans": () =>
      stepped && options.always !== true
        ? { status: 201, body: { id: "b1" } }
        : problem(401, "step_up_required", {
            stepUpUrl: "/auth/step-up?for=ban",
          }),
  });
  const client = createSecurityClient(securityConfig(), breakGlassStore(null), {
    fetch: api.fetch,
  });
  const action = () => dataOf(client.client.post("/bans", { body: BAN }));
  return { api, action, markStepped: () => (stepped = true) };
}

/** The `POST /bans` calls made. */
function bans(api: ReturnType<typeof stepUpApi>["api"]) {
  return api.calls.filter(
    (call) => call.method === "POST" && call.path === "/bans",
  );
}

/** Waits a little. */
function tick(ms = 20): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits until `check` holds (the closed-popup poll runs every 250 ms). */
async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await tick(10);
  }
}

/** The current prompt's phase, or `null`. */
const phase = () => stepUpPrompt()?.phase ?? null;

/** A watcher standing in for the mounted notice, removed after each test. */
let unwatch: (() => void) | undefined;

/** Watches the prompt as the app's notice does. */
function watch(): void {
  unwatch = watchStepUp(() => {});
}

afterEach(() => {
  stepUpPrompt()?.cancel();
  unwatch?.();
  unwatch = undefined;
});

/** The not-confirmed error a failed step-up leaves, checked for naming no URL. */
function expectNotConfirmed(error: unknown, detail: RegExp): void {
  expect(error).toBeInstanceOf(ApiError);
  const api = error as ApiError;
  expect(api.code).toBe("step_up_required");
  expect(api.status).toBe(401);
  expect(api.title).toBe("Not confirmed");
  expect(api.detail).toMatch(detail);
  expect(api.context).toEqual({});
  expectUndefined(api.stepUpUrl, "the step-up URL");
  expect(`${api.message} ${api.detail}`).not.toContain("/auth/step-up");
}

describe("awaitStepUp", () => {
  it("resolves how one opening ended: ok, refused, closed or blocked", async () => {
    let fake = fakeWindow();
    let result = awaitStepUp("/auth/step-up", fake.win);
    fake.post("https://evil.example.net", {
      type: STEP_UP_MESSAGE_TYPE,
      ok: true,
    });
    fake.signal(true);
    expect(await result).toBe("ok");
    expect(fake.listeners.size).toBe(0);

    result = awaitStepUp("/auth/step-up", fake.win);
    fake.signal(false);
    expect(await result).toBe("refused");

    fake = fakeWindow();
    result = awaitStepUp("/auth/step-up", fake.win);
    fake.closePopup();
    expect(await result).toBe("closed");
    expect(fake.listeners.size).toBe(0);

    expect(
      await awaitStepUp("/auth/step-up", fakeWindow({ blocked: true }).win),
    ).toBe("blocked");
  });
});

describe("withStepUp", () => {
  it("opens stepUpUrl, and on the host's ok from its origin retries the action once", async () => {
    const { api, action, markStepped } = stepUpApi();
    const fake = fakeWindow();
    const result = withStepUp(action, fake.win);
    await until(() => fake.opened.length === 1, "the popup");
    expect(fake.opened).toEqual([`${ORIGIN}/auth/step-up?for=ban`]);
    // A message from another origin, and one of another type, are ignored.
    fake.post("https://evil.example.net", {
      type: STEP_UP_MESSAGE_TYPE,
      ok: true,
    });
    fake.post(ORIGIN, { type: "something-else", ok: true });
    markStepped();
    fake.signal(true);
    expect((await result).id).toBe("b1");
    expect(bans(api).length).toBe(2);
    expect(fake.listeners.size).toBe(0);
    expectAbsent(stepUpPrompt(), "the prompt");
  });

  it("with no notice watching, a popup closed without the message retries nothing and fails, naming no URL", async () => {
    const { api, action } = stepUpApi();
    const fake = fakeWindow();
    const result = withStepUp(action, fake.win);
    await until(() => fake.opened.length === 1, "the popup");
    expect(phase()).toBe("waiting");
    fake.closePopup();
    expectNotConfirmed(
      await result.catch((failure: unknown) => failure),
      /wasn't confirmed/,
    );
    expect(bans(api).length).toBe(1);
    expect(fake.listeners.size).toBe(0);
    expectAbsent(stepUpPrompt(), "the prompt");
  });

  it("with no notice watching, ok: false and a blocked popup retry nothing", async () => {
    const refused = stepUpApi();
    const fake = fakeWindow();
    const result = withStepUp(refused.action, fake.win);
    await until(() => fake.opened.length === 1, "the popup");
    fake.signal(false);
    expectNotConfirmed(
      await result.catch((failure: unknown) => failure),
      /wasn't confirmed/,
    );
    expect(bans(refused.api).length).toBe(1);

    const blocked = stepUpApi();
    expectNotConfirmed(
      await withStepUp(blocked.action, fakeWindow({ blocked: true }).win).catch(
        (failure: unknown) => failure,
      ),
      /wasn't confirmed/,
    );
    expect(bans(blocked.api).length).toBe(1);
  });

  it("with the notice watching, a closed popup waits; opening it again and confirming retries once", async () => {
    watch();
    const { api, action, markStepped } = stepUpApi();
    const fake = fakeWindow();
    let settled = false;
    const result = withStepUp(action, fake.win).finally(() => {
      settled = true;
    });
    await until(() => phase() === "waiting", "waiting");
    fake.closePopup();
    await until(() => phase() === "closed", "closed");
    await tick(300);
    // The negative control of the test above: watched, it waits for the user.
    expect(settled).toBe(false);
    expect(bans(api).length).toBe(1);
    stepUpPrompt()!.open();
    expect(fake.opened.length).toBe(2);
    expect(phase()).toBe("waiting");
    markStepped();
    fake.signal(true);
    expect((await result).id).toBe("b1");
    expect(bans(api).length).toBe(2);
    expectAbsent(stepUpPrompt(), "the prompt");
    expect(fake.listeners.size).toBe(0);
  });

  it("with the notice watching, a blocked popup is offered again, and opens from the click", async () => {
    watch();
    const { api, action, markStepped } = stepUpApi();
    const fake = fakeWindow({ blocked: true });
    const result = withStepUp(action, fake.win);
    await until(() => phase() === "blocked", "blocked");
    expect(bans(api).length).toBe(1);
    // Still blocked: the prompt stays.
    stepUpPrompt()!.open();
    expect(phase()).toBe("blocked");
    fake.state.blocked = false;
    stepUpPrompt()!.open();
    expect(phase()).toBe("waiting");
    markStepped();
    fake.signal(true);
    expect((await result).id).toBe("b1");
    expect(fake.opened.length).toBe(3);
    expect(bans(api).length).toBe(2);
  });

  it("with the notice watching, ok: false is offered again; cancelling fails the action, naming no URL", async () => {
    watch();
    const { api, action } = stepUpApi();
    const fake = fakeWindow();
    const result = withStepUp(action, fake.win);
    await until(() => phase() === "waiting", "waiting");
    fake.signal(false);
    expect(phase()).toBe("refused");
    stepUpPrompt()!.cancel();
    expectNotConfirmed(
      await result.catch((failure: unknown) => failure),
      /wasn't confirmed/,
    );
    expect(bans(api).length).toBe(1);
    expectAbsent(stepUpPrompt(), "the prompt");
    expect(fake.listeners.size).toBe(0);
  });

  it("cancelling while the popup is open closes it and stops listening", async () => {
    watch();
    const { action } = stepUpApi();
    const fake = fakeWindow();
    const result = withStepUp(action, fake.win);
    await until(() => phase() === "waiting", "waiting");
    stepUpPrompt()!.cancel();
    expectNotConfirmed(
      await result.catch((failure: unknown) => failure),
      /wasn't confirmed/,
    );
    expect(fake.state.closes).toBe(1);
    expect(fake.listeners.size).toBe(0);
  });

  it("two actions wanting the same step-up share one popup, and both are retried", async () => {
    const first = stepUpApi();
    const second = stepUpApi();
    const fake = fakeWindow();
    const results = Promise.all([
      withStepUp(first.action, fake.win),
      withStepUp(second.action, fake.win),
    ]);
    await until(
      () => bans(first.api).length === 1 && bans(second.api).length === 1,
      "both actions",
    );
    await tick();
    expect(fake.opened.length).toBe(1);
    first.markStepped();
    second.markStepped();
    fake.signal(true);
    expect((await results).map((answer) => answer.id)).toEqual(["b1", "b1"]);
    expect(fake.opened.length).toBe(1);
  });

  it("a retry the API still answers step_up_required fails as a confirmation that didn't go through", async () => {
    const { api, action, markStepped } = stepUpApi({ always: true });
    const fake = fakeWindow();
    const result = withStepUp(action, fake.win);
    await until(() => fake.opened.length === 1, "the popup");
    markStepped();
    fake.signal(true);
    expectNotConfirmed(
      await result.catch((failure: unknown) => failure),
      /didn't go through/,
    );
    expect(bans(api).length).toBe(2);
    expect(fake.opened.length).toBe(1);
  });

  it("any other failure passes through without a popup", async () => {
    const api = mockApi("/security/api", {
      "POST /bans": problem(403, "forbidden"),
    });
    const client = createSecurityClient(
      securityConfig(),
      breakGlassStore(null),
      { fetch: api.fetch },
    );
    const fake = fakeWindow();
    const error = await withStepUp(
      () => dataOf(client.client.post("/bans", { body: BAN })),
      fake.win,
    ).catch((failure: unknown) => failure);
    expect((error as ApiError).status).toBe(403);
    expect(fake.opened).toEqual([]);
  });
});
