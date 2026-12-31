/**
 * The CAPTCHA widgets of `./challenge/browser`, on a fake page (no
 * network, no browser): the script loader (once, with the nonce, the
 * `onload` callback, a failure retried), each hosted provider drawn
 * through its API with its callbacks, reCAPTCHA v3 executed at the action
 * and only from Google's hosts, the proof of work solved in a Worker and
 * on the page's thread where none can be made, `attachCaptcha` on a form,
 * and `solveCaptchaProblem` against a real gate's refusal. Headless Chrome
 * runs the same code in `captchaBrowser.e2e.test.ts`.
 */
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";
import {
  attachCaptcha,
  executeRecaptcha,
  hcaptchaLoader,
  isCaptchaProblem,
  loadCaptchaScript,
  powLoader,
  recaptchaLoader,
  renderCaptcha,
  solveCaptchaProblem,
  turnstileLoader,
} from "../../lib/challenge/browser/index";
import type {
  CaptchaProblem,
  CaptchaProblemProvider,
} from "../../lib/challenge/browser/index";
import { captchaProviders } from "../../lib/captcha/providers";
import { turnstile } from "../../lib/challenge/captcha";
import { powChallenge } from "../../lib/challenge/pow";
import { recaptcha } from "../../lib/challenge/recaptcha";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy } from "../../lib/index";
import { withSecurity } from "../../lib/serve/index";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";
import { fakeApi, install, loaded, uninstall } from "./fakeDom";
import type { FakeDocument, FakeElement, FakeForm } from "./fakeDom";

let page: FakeDocument;
beforeEach(() => {
  page = install();
});
afterEach(() => uninstall());

/** Settles pending microtasks and promise chains. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A Turnstile entry, as a refusal lists it. */
const TURNSTILE: CaptchaProblemProvider = {
  provider: "turnstile",
  field: "cf-turnstile-response",
  action: "login",
  data: { siteKey: "site-key", field: "cf-turnstile-response" },
};

describe("loadCaptchaScript", () => {
  it("inserts the script once, with the nonce and an onload callback, and resolves when it calls back", async () => {
    let settled = false;
    const first = loadCaptchaScript(turnstileLoader, { nonce: "n0nce" }).then(
      () => (settled = true),
    );
    const second = loadCaptchaScript(turnstileLoader, { nonce: "n0nce" });
    const [script, ...others] = page.scripts();
    expect(others).toHaveLength(0);
    expect(script?.nonce).toBe("n0nce");
    expect(script?.async).toBe(true);
    const url = new URL(String(script?.src));
    expect(url.origin + url.pathname).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/api.js",
    );
    expect(url.searchParams.get("render")).toBe("explicit");
    await tick();
    expect(settled).toBe(false);
    (globalThis as Record<string, unknown>).turnstile = fakeApi().api;
    loaded(script!);
    await first;
    await second;
    expect(settled).toBe(true);
    // Loaded, its global there: no second script.
    await loadCaptchaScript(turnstileLoader);
    expect(page.scripts()).toHaveLength(1);
  });

  it("adds nothing for a script the page loaded itself, and nothing for the proof of work", async () => {
    (globalThis as Record<string, unknown>).hcaptcha = fakeApi().api;
    await loadCaptchaScript(hcaptchaLoader);
    await loadCaptchaScript(powLoader);
    expect(page.scripts()).toHaveLength(0);
  });

  it("rejects when the script fails to load, and inserts it again on the next call", async () => {
    const failing = loadCaptchaScript(hcaptchaLoader);
    const [script] = page.scripts();
    expect(
      new URL(String(script?.src)).searchParams.get("recaptchacompat"),
    ).toBe("off");
    (script?.onerror as () => void)();
    await expect(failing).rejects.toThrow("did not load");
    await failing.catch(() => {});
    expect(page.scripts()).toHaveLength(0);
    const again = loadCaptchaScript(hcaptchaLoader);
    expect(page.scripts()).toHaveLength(1);
    loaded(page.scripts()[0]!);
    await again;
  });

  it("loads reCAPTCHA from www.recaptcha.net when asked, and refuses any other host", () => {
    void loadCaptchaScript(recaptchaLoader, { host: "www.recaptcha.net" });
    expect(new URL(String(page.scripts()[0]?.src)).host).toBe(
      "www.recaptcha.net",
    );
    expect(() =>
      loadCaptchaScript(recaptchaLoader, { host: "evil.example" }),
    ).toThrow('host must be "www.google.com" or "www.recaptcha.net"');
  });

  it("is a TypeError where there is no page", () => {
    uninstall();
    expect(() => loadCaptchaScript(turnstileLoader)).toThrow(
      "needs a page: there is no document here",
    );
  });
});

/** Draws `descriptor` with `loader`'s script answering at once, over a fake API on `global`. */
async function drawn(global: string, descriptor: CaptchaProblemProvider) {
  const fake = fakeApi();
  const element = page.createElement("div");
  page.body.appendChild(element);
  const widget = renderCaptcha(element, descriptor, { nonce: "n" });
  (globalThis as Record<string, unknown>)[global] = fake.api;
  loaded(page.scripts().at(-1)!);
  await tick();
  return { fake, element, widget };
}

describe("the hosted widgets", () => {
  it("Turnstile: draws at the refusal's action and resolves with the token its callback gives", async () => {
    const { fake, element, widget } = await drawn("turnstile", TURNSTILE);
    expect(fake.widgets[0]?.element).toBe(element);
    expect(fake.widgets[0]?.params).toMatchObject({
      sitekey: "site-key",
      action: "login",
      "response-field-name": "cf-turnstile-response",
    });
    let token: string | undefined;
    void widget.token().then((t) => (token = t));
    await tick();
    expect(token).toBeUndefined();
    fake.fire(0, "callback", "tok-1");
    await tick();
    expect(token).toBe("tok-1");
    expect(await widget.token()).toBe("tok-1");
  });

  it("waits for a new token after an expiry or a reset, and fails with the provider's error", async () => {
    const { fake, widget } = await drawn("turnstile", TURNSTILE);
    fake.fire(0, "callback", "tok-1");
    fake.fire(0, "expired-callback");
    let token: string | undefined;
    void widget.token().then((t) => (token = t));
    await tick();
    expect(token).toBeUndefined();
    fake.fire(0, "callback", "tok-2");
    await tick();
    expect(token).toBe("tok-2");
    widget.reset();
    expect(fake.calls).toContain("reset 0");
    const waiting = widget.token();
    expect(fake.fire(0, "error-callback", "110200")).toBe(true);
    await expect(waiting).rejects.toThrow("Turnstile failed (110200)");
  });

  it("removes the widget through the API, and token() rejects after", async () => {
    const { fake, element, widget } = await drawn("turnstile", TURNSTILE);
    element.appendChild(page.createElement("iframe"));
    widget.remove();
    expect(fake.calls).toContain("remove 0");
    expect(element.children).toHaveLength(0);
    await expect(widget.token()).rejects.toThrow("was removed");
  });

  it("hCaptcha: draws with its site key", async () => {
    const { fake, widget } = await drawn("hcaptcha", {
      provider: "hcaptcha",
      field: "h-captcha-response",
      data: { siteKey: "h-key", field: "h-captcha-response" },
    });
    expect(fake.widgets[0]?.params.sitekey).toBe("h-key");
    fake.fire(0, "callback", "h-token");
    expect(await widget.token()).toBe("h-token");
  });

  it("reCAPTCHA v2 invisible: runs the badge with execute when the token is asked for, once", async () => {
    const { fake, widget } = await drawn("grecaptcha", {
      provider: "recaptcha",
      field: "g-recaptcha-response",
      data: {
        siteKey: "g-key",
        version: 2,
        size: "invisible",
        host: "www.google.com",
      },
    });
    // reCAPTCHA's API has no remove.
    delete (fake.api as { remove?: unknown }).remove;
    expect(fake.widgets[0]?.params).toMatchObject({
      sitekey: "g-key",
      size: "invisible",
    });
    const first = widget.token();
    const second = widget.token();
    await tick();
    expect(fake.calls.filter((call) => call.startsWith("execute"))).toEqual([
      "execute 0",
    ]);
    fake.fire(0, "callback", "g-token");
    expect([await first, await second]).toEqual(["g-token", "g-token"]);
    // reCAPTCHA has no remove: it is reset, and the element emptied.
    widget.remove();
    expect(fake.calls.at(-1)).toBe("reset 0");
  });

  it("refuses a descriptor without a site key, and an element that is not one", () => {
    expect(() =>
      renderCaptcha(page.createElement("div"), { ...TURNSTILE, data: {} }),
    ).toThrow("the descriptor has no site key");
    expect(() =>
      renderCaptcha(null as unknown as FakeElement, TURNSTILE),
    ).toThrow("Turnstile needs an element to draw in");
    expect(() =>
      renderCaptcha(page.createElement("div"), {
        provider: "mine",
        field: "my-field",
        data: {},
      }),
    ).toThrow('no built-in widget draws "mine"');
  });
});

describe("reCAPTCHA v3", () => {
  /** A fake v3 `grecaptcha`, recording each execute. */
  function v3() {
    const executed: unknown[][] = [];
    (globalThis as Record<string, unknown>).grecaptcha = {
      ready: (callback: () => void) => callback(),
      execute: async (...args: unknown[]) => {
        executed.push(args);
        return `v3-token-${executed.length}`;
      },
      render: () => 0,
      reset: () => {},
    };
    return executed;
  }

  it("executeRecaptcha loads the key's script, then gets a token at the action", async () => {
    const pending = executeRecaptcha({
      siteKey: "v3-key",
      action: "login",
      nonce: "n",
    });
    const script = page.scripts()[0]!;
    const url = new URL(String(script.src));
    expect(url.host).toBe("www.google.com");
    expect(url.searchParams.get("render")).toBe("v3-key");
    expect(script.nonce).toBe("n");
    const executed = v3();
    loaded(script);
    expect(await pending).toBe("v3-token-1");
    expect(executed).toEqual([["v3-key", { action: "login" }]]);
  });

  it("refuses an action Google does not take, and a host that is not Google's", async () => {
    await expect(
      executeRecaptcha({ siteKey: "k", action: "log in" }),
    ).rejects.toThrow('action must be letters, digits, "/" and "_"');
    await expect(
      executeRecaptcha({ siteKey: "k", action: "login", host: "evil.example" }),
    ).rejects.toThrow("host must be");
  });

  it("a v3 descriptor draws nothing and executes afresh at the rule's action on every token()", async () => {
    const executed = v3();
    const element = page.createElement("div");
    const widget = renderCaptcha(element, {
      provider: "recaptcha",
      field: "g-recaptcha-response",
      action: "signup",
      data: { siteKey: "v3-key", version: 3, host: "www.google.com" },
    });
    expect(await widget.token()).toBe("v3-token-1");
    expect(await widget.token()).toBe("v3-token-2");
    expect(executed.map(([, options]) => options)).toEqual([
      { action: "signup" },
      { action: "signup" },
    ]);
    expect(element.children).toHaveLength(0);
    expect(page.scripts()).toHaveLength(0);
  });

  it("negative control: a host in the refusal's data that is not Google's is refused, not loaded", () => {
    expect(() =>
      renderCaptcha(page.createElement("div"), {
        provider: "recaptcha",
        field: "g-recaptcha-response",
        data: { siteKey: "k", version: 2, host: "evil.example" },
      }),
    ).toThrow("host must be");
    expect(page.scripts()).toHaveLength(0);
  });

  it("does not draw a reCAPTCHA entry that names no version", () => {
    expect(
      recaptchaLoader.accepts({
        provider: "recaptcha",
        field: "g-recaptcha-response",
        data: { siteKey: "k" },
      }),
    ).toBe(false);
  });
});

const POW_SECRET = "widget-pow-secret-0123456789-0123456789";
const CONTEXT = { client: "203.0.113.5", risk: 0, hostname: "app.test" };

/** A fresh proof of work's entry, and its provider. */
async function powEntry(): Promise<{
  entry: CaptchaProblemProvider;
  pow: ReturnType<typeof powChallenge>;
}> {
  const pow = powChallenge({ secret: POW_SECRET, maxNumber: 3000 });
  const { data } = await pow.issue(CONTEXT);
  return {
    entry: { provider: "pow", field: "altcha", data: data ?? null },
    pow,
  };
}

describe("the proof of work's widget", () => {
  const RealWorker = globalThis.Worker;
  afterAll(() => {
    globalThis.Worker = RealWorker;
  });

  it("solves in a Worker made on call, with an answer the server verifies", async () => {
    let made = 0;
    globalThis.Worker = class extends RealWorker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        made++;
      }
    } as typeof Worker;
    try {
      const { entry, pow } = await powEntry();
      expect(made).toBe(0);
      const widget = renderCaptcha(page.createElement("div"), entry);
      expect(made).toBe(1);
      const answer = await widget.token();
      expect((await pow.verify(answer, CONTEXT)).ok).toBe(true);
    } finally {
      globalThis.Worker = RealWorker;
    }
  });

  it("solves on the page's thread where no Worker can be made, or where it fails", async () => {
    for (const Broken of [
      class {
        constructor() {
          throw new Error("refused by the page's CSP");
        }
      },
      class {
        onerror: ((event: object) => void) | null = null;
        postMessage() {
          setTimeout(() => this.onerror?.({}), 0);
        }
        terminate() {}
      },
      undefined,
    ]) {
      globalThis.Worker = Broken as unknown as typeof Worker;
      try {
        const { entry, pow } = await powEntry();
        const answer = await powLoader
          .render(page.createElement("div"), entry)
          .token();
        expect((await pow.verify(answer, CONTEXT)).ok).toBe(true);
      } finally {
        globalThis.Worker = RealWorker;
      }
    }
  });

  it("stops on remove: token() rejects, and a reset solves again", async () => {
    const { entry } = await powEntry();
    const widget = renderCaptcha(page.createElement("div"), entry);
    widget.reset();
    expect(typeof (await widget.token())).toBe("string");
    widget.remove();
    await expect(widget.token()).rejects.toThrow("was removed");
  });

  it("refuses data that is not a proof of work's", () => {
    expect(() =>
      powLoader.render(page.createElement("div"), {
        provider: "pow",
        field: "altcha",
        data: { algorithm: "MD5" },
      }),
    ).toThrow("not a proof of work's challenge");
  });
});

describe("attachCaptcha", () => {
  it("holds a submission until the token is there, puts it in the field, sends again, and resets after", async () => {
    const form = page.createElement("form") as FakeForm;
    page.body.appendChild(form);
    const { entry } = await powEntry();
    const detach = attachCaptcha(form, entry);
    // The widget's holder, at the end of the form.
    expect(form.children.map((child) => child.tagName)).toEqual(["div"]);
    form.requestSubmit();
    expect(form.sent).toEqual([]);
    for (let i = 0; i < 200 && form.sent.length === 0; i++) await Bun.sleep(5);
    expect(form.sent).toHaveLength(1);
    expect(form.sent[0]?.altcha?.length).toBeGreaterThan(10);
    await tick();
    // Single use: the field is emptied for the next submission.
    expect(form.elements.namedItem("altcha")?.value).toBe("");
    detach();
    expect(form.children).toHaveLength(0);
    expect(form.listeners).toHaveLength(0);
  });

  it("lets a form whose field holds a token go at once, then resets the widget", async () => {
    const form = page.createElement("form") as FakeForm;
    const holder = page.createElement("div");
    form.appendChild(holder);
    attachCaptcha(form, TURNSTILE, { element: holder, nonce: "n" });
    const fake = fakeApi();
    (globalThis as Record<string, unknown>).turnstile = fake.api;
    loaded(page.scripts()[0]!);
    await tick();
    // The provider's own field, filled by its widget.
    const field = page.createElement("input");
    field.name = "cf-turnstile-response";
    field.value = "solved";
    holder.appendChild(field);
    form.requestSubmit();
    expect(form.sent).toEqual([{ "cf-turnstile-response": "solved" }]);
    await tick();
    expect(fake.calls).toContain("reset 0");
  });
});

// Every token Turnstile is sent fails: a test that passes went to the proof of work.
const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  tokens: {},
  fallback: "fail",
});
afterAll(() => fake.close());

describe("solveCaptchaProblem, against a real gate's refusal", () => {
  const policy = {
    captcha: {
      rules: [
        {
          id: "form",
          when: { path: { equals: "/form" } },
          provider: ["turnstile", "pow"],
        },
      ],
    },
  } as SecurityPolicy;
  const security = createSecurity<Request>({
    policy,
    logger: () => {},
    captcha: captchaProviders({
      turnstile: turnstile({
        siteKey: "site-key",
        secret: "s",
        verifyUrl: fake.url("turnstile"),
      }),
      pow: powChallenge({ secret: POW_SECRET, maxNumber: 2000 }),
    }),
  });
  const handler = withSecurity(security, () => new Response("ok"), {
    logger: () => {},
  });
  const server = { requestIP: () => ({ address: "203.0.113.7" }) };
  const send = (headers: Record<string, string> = {}) =>
    handler(
      new Request("http://app.test/form", { method: "POST", headers }),
      server,
    );

  it("solves the first CAPTCHA the page can (the proof of work, with no element for Turnstile), and the retry passes", async () => {
    const refused = await send();
    expect(refused.status).toBe(403);
    const problem: unknown = await refused.json();
    expect(isCaptchaProblem(problem)).toBe(true);
    const solution = await solveCaptchaProblem(problem as CaptchaProblem);
    expect(solution.header).toBe("x-captcha-response");
    expect(solution.provider).toBe("pow");
    const passed = await send({
      [solution.header]: solution.token,
      "x-captcha-provider": solution.provider!,
    });
    expect(passed.status).toBe(200);
    expect(await passed.text()).toBe("ok");
  });

  it("negative control: the token sent without naming its provider goes to Turnstile, and fails", async () => {
    const problem = (await (await send()).json()) as CaptchaProblem;
    const solution = await solveCaptchaProblem(problem);
    const refused = await send({ [solution.header]: solution.token });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as CaptchaProblem).code).toBe(
      "captcha_failed",
    );
  });

  it("is a TypeError when the page can draw none of them", async () => {
    await expect(
      solveCaptchaProblem({
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        code: "captcha_required",
        captcha: { providers: [{ provider: "mine", field: "x", data: {} }] },
      }),
    ).rejects.toThrow("draws none of the CAPTCHAs offered (mine)");
  });

  it("the reCAPTCHA refusal names its version, size and host", async () => {
    const issued = await recaptcha({
      version: 2,
      size: "invisible",
      siteKey: "k",
      secret: "s",
      host: "www.recaptcha.net",
    }).issue(CONTEXT);
    expect(issued.data).toEqual({
      siteKey: "k",
      field: "g-recaptcha-response",
      version: 2,
      size: "invisible",
      host: "www.recaptcha.net",
    });
    const v3 = await recaptcha({
      version: 3,
      siteKey: "k",
      secret: "s",
      action: "login",
    }).issue(CONTEXT);
    expect(v3.data).toEqual({
      siteKey: "k",
      field: "g-recaptcha-response",
      action: "login",
      version: 3,
      host: "www.google.com",
    });
  });
});

describe("isCaptchaProblem", () => {
  it("recognises the three refusals and nothing else", () => {
    const problem = {
      type: "about:blank",
      title: "Forbidden",
      status: 403,
      code: "captcha_required",
      captcha: { providers: [TURNSTILE], header: "x-captcha-response" },
    };
    expect(isCaptchaProblem(problem)).toBe(true);
    expect(isCaptchaProblem({ ...problem, code: "captcha_failed" })).toBe(true);
    expect(
      isCaptchaProblem({
        ...problem,
        code: "captcha_unavailable",
        status: 503,
      }),
    ).toBe(true);
    expect(isCaptchaProblem({ ...problem, code: "challenge_required" })).toBe(
      false,
    );
    expect(isCaptchaProblem({ ...problem, captcha: { providers: [{}] } })).toBe(
      false,
    );
    expect(
      isCaptchaProblem({ ...problem, captcha: { providers: [], header: 1 } }),
    ).toBe(false);
    expect(isCaptchaProblem(null)).toBe(false);
  });
});
