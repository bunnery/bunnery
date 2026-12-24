/**
 * reCAPTCHA v2 and v3 against a fake siteverify: what is posted, the score
 * and action checks, scoreless answers refused by v3, the widget's
 * descriptor and challenge page for each mode, `www.recaptcha.net`, and the
 * published test pair. No call leaves the machine.
 */
import { ConfigError, createTestLogger } from "@bunnery/common";
import { describe, expect, it } from "bun:test";
import type { VerifyFetch } from "../../lib/challenge/captcha";
import { challengeCsp, challengePage } from "../../lib/challenge/page";
import { recaptcha } from "../../lib/challenge/recaptcha";
import type { RecaptchaOptions } from "../../lib/challenge/recaptcha";
import type { ChallengeContext } from "../../lib/challenge/types";

const CONTEXT: ChallengeContext = {
  client: "203.0.113.10",
  risk: 0,
  hostname: "app.test",
};

/** A fake siteverify answering `answer`, recording each post. */
function fake(answer: unknown) {
  const posted: { url: string; form: Record<string, string> }[] = [];
  const fetch: VerifyFetch = (url, init) => {
    posted.push({ url, form: Object.fromEntries(init.body) });
    return Promise.resolve(Response.json(answer));
  };
  return { fetch, posted };
}

/** The answers of the two versions. */
const V2 = {
  success: true,
  challenge_ts: "2026-12-24T00:00:00Z",
  hostname: "app.test",
};
const V3 = { ...V2, score: 0.9, action: "login" };

/** A directive's sources in a policy. */
function sources(csp: string, directive: string): string[] {
  const part = csp.split("; ").find((p) => p.startsWith(`${directive} `));
  return part ? part.split(" ").slice(1) : [];
}

describe("recaptcha v2", () => {
  it("posts to Google's siteverify and passes an answer on this host", async () => {
    const verifier = fake(V2);
    const provider = recaptcha({
      version: 2,
      siteKey: "site",
      secret: "s3cret",
      fetch: verifier.fetch,
    });
    expect(provider.id).toBe("recaptcha");
    expect(provider.field).toBe("g-recaptcha-response");
    expect(await provider.verify("token", CONTEXT)).toEqual({ ok: true });
    expect(verifier.posted[0]!.url).toBe(
      "https://www.google.com/recaptcha/api/siteverify",
    );
    expect(verifier.posted[0]!.form).toEqual({
      secret: "s3cret",
      response: "token",
      remoteip: "203.0.113.10",
    });
    expect(provider.answers).toMatchObject({ score: false, action: false });
  });

  it("refuses an action or a minScore, which a v2 answer cannot carry", () => {
    const loose = recaptcha as (options: object) => unknown;
    expect(() =>
      loose({ version: 2, siteKey: "k", secret: "s", action: "login" }),
    ).toThrow(
      "recaptcha(): action is not supported by version 2, whose answers name no action; remove it, or use version: 3",
    );
    expect(() =>
      loose({ version: 2, siteKey: "k", secret: "s", minScore: 0.5 }),
    ).toThrow(
      "recaptcha(): minScore is not supported by version 2, whose answers carry no score; remove it, or use version: 3",
    );
    // A check asking a v2 provider for a score fails every token.
    return recaptcha({
      version: 2,
      siteKey: "k",
      secret: "s",
      fetch: fake(V2).fetch,
    })
      .assess("t", { minScore: 0.5 }, CONTEXT)
      .then((assessment) => expect(assessment.reason).toBe("score"));
  });

  it("renders the checkbox, compact or invisible", async () => {
    const checkbox = await recaptcha({
      version: 2,
      siteKey: 'k"1',
      secret: "s",
    }).issue(CONTEXT);
    expect(checkbox.html).toBe(
      '<div class="g-recaptcha" data-sitekey="k&quot;1" data-callback="bunSecuritySolved"></div>',
    );
    expect(checkbox.scripts).toEqual([
      "https://www.google.com/recaptcha/api.js",
    ]);
    expect(checkbox.script).toBeUndefined();
    const compact = await recaptcha({
      version: 2,
      siteKey: "k",
      secret: "s",
      size: "compact",
    }).issue(CONTEXT);
    expect(compact.html).toContain('data-size="compact"');
    const invisible = await recaptcha({
      version: 2,
      siteKey: "k",
      secret: "s",
      size: "invisible",
    }).issue(CONTEXT);
    expect(invisible.html).toContain('data-size="invisible"');
    expect(invisible.scripts).toEqual([
      "https://www.google.com/recaptcha/api.js?onload=bunSecurityRecaptcha",
    ]);
    expect(invisible.script).toContain("grecaptcha.execute()");
  });
});

describe("recaptcha v3", () => {
  /** A v3 provider answering `answer`. */
  const v3 = (answer: unknown, extra: Partial<RecaptchaOptions> = {}) =>
    recaptcha({
      version: 3,
      siteKey: "site",
      secret: "s",
      fetch: fake(answer).fetch,
      ...extra,
    } as RecaptchaOptions);

  it("passes a score at or over 0.5 by default, reading the score and action", async () => {
    const assessment = await v3({ ...V3, score: 0.5 }).assess("t", {}, CONTEXT);
    expect(assessment.ok).toBe(true);
    expect(assessment.score).toBe(0.5);
    expect(assessment.action).toBe("login");
    const low = await v3({ ...V3, score: 0.4 }).assess("t", {}, CONTEXT);
    expect(low.reason).toBe("score");
    expect(low.detail).toBe("score 0.4 under 0.5");
  });

  it("refuses an answer without a score: a v2 token never satisfies v3", async () => {
    const assessment = await v3(V2).assess("t", {}, CONTEXT);
    expect(assessment.reason).toBe("score");
    expect(assessment.detail).toBe("no score in the answer");
    // Even with the bar at 0, where any score would pass.
    const anyScore = await v3(V2, { minScore: 0 }).assess("t", {}, CONTEXT);
    expect(anyScore.reason).toBe("score");
    expect((await v3(V3, { minScore: 0 }).assess("u", {}, CONTEXT)).ok).toBe(
      true,
    );
    expect(
      (await v3({ ...V2, score: "0.9" }).assess("t", {}, CONTEXT)).reason,
    ).toBe("score");
  });

  it("takes minScore and action from the provider, and a check's over them", async () => {
    const strict = v3({ ...V3, score: 0.7 }, { minScore: 0.8 });
    expect((await strict.assess("a", {}, CONTEXT)).reason).toBe("score");
    expect((await strict.assess("b", { minScore: 0.6 }, CONTEXT)).ok).toBe(
      true,
    );
    const login = v3(V3, { action: "login" });
    expect((await login.assess("c", {}, CONTEXT)).ok).toBe(true);
    expect(
      (await login.assess("d", { action: "signup" }, CONTEXT)).reason,
    ).toBe("action");
  });

  it("refuses a bad action, minScore, version, size or host at construction", () => {
    const loose = recaptcha as (options: object) => unknown;
    for (const [extra, message] of [
      [{ version: 3, action: "log in" }, /action must be letters/],
      [{ version: 3, minScore: 2 }, /minScore must be a number from 0 to 1/],
      [{ version: 4 }, "recaptcha(): version must be 2 or 3; got 4"],
      [{ version: 2, size: "huge" }, /size must be/],
      [{ version: 2, host: "evil.test" }, /host must be/],
    ] as const) {
      expect(() => loose({ siteKey: "k", secret: "s", ...extra })).toThrow(
        message,
      );
      expect(() => loose({ siteKey: "k", secret: "s", ...extra })).toThrow(
        ConfigError,
      );
    }
  });

  it("executes on load in the challenge page, at its action, under the CSP", async () => {
    const provider = recaptcha({
      version: 3,
      siteKey: "si</script>te",
      secret: "s",
      action: "signup",
    });
    const descriptor = await provider.issue(CONTEXT);
    expect(descriptor.scripts).toEqual([
      "https://www.google.com/recaptcha/api.js?render=si%3C%2Fscript%3Ete&onload=bunSecurityRecaptcha",
    ]);
    expect(descriptor.html).toContain('name="g-recaptcha-response"');
    expect(descriptor.script).toContain('{ action: "signup" }');
    // The site key cannot close the inline script.
    expect(descriptor.script).not.toContain("</script>");
    expect(descriptor.script).toContain("si\\u003c/script>te");
    const csp = challengeCsp(descriptor, "n");
    expect(sources(csp, "script-src")).toEqual([
      "'nonce-n'",
      "https://www.google.com",
      "https://www.google.com/recaptcha/",
      "https://www.gstatic.com/recaptcha/",
    ]);
    expect(sources(csp, "frame-src")).toEqual([
      "https://www.google.com/recaptcha/",
      "https://recaptcha.google.com/recaptcha/",
    ]);
    const page = await challengePage(descriptor, {
      action: "/__bun-security/challenge",
      returnTo: "/",
      title: "Checking",
      status: 403,
    }).text();
    expect(page).toContain("window.bunSecurityRecaptcha");
    // Without an action of its own, the page executes "challenge", unchecked.
    const plain = await recaptcha({
      version: 3,
      siteKey: "k",
      secret: "s",
    }).issue(CONTEXT);
    expect(plain.script).toContain('{ action: "challenge" }');
  });

  it("loads and verifies on www.recaptcha.net when asked", async () => {
    const verifier = fake(V3);
    const provider = recaptcha({
      version: 3,
      siteKey: "k",
      secret: "s",
      host: "www.recaptcha.net",
      fetch: verifier.fetch,
    });
    await provider.assess("t", {}, CONTEXT);
    expect(verifier.posted[0]!.url).toBe(
      "https://www.recaptcha.net/recaptcha/api/siteverify",
    );
    const descriptor = await provider.issue(CONTEXT);
    expect(descriptor.scripts![0]).toStartWith(
      "https://www.recaptcha.net/recaptcha/api.js?",
    );
    expect(descriptor.origins?.frame).toEqual([
      "https://www.recaptcha.net/recaptcha/",
    ]);
  });
});

describe("reCAPTCHA's published test pair", () => {
  const TEST = {
    siteKey: "6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI",
    secret: "6LeIxAcTAAAAAGG-vFI1TnRWxMZNFuojJ4WifJWe",
  };
  const ANSWER = {
    success: true,
    challenge_ts: "2026-12-23T11:34:42Z",
    hostname: "testkey.google.com",
  };

  it("is refused outside test mode, and passes v2 in test mode on its fixed host", async () => {
    const { logger, events } = createTestLogger();
    const off = recaptcha({
      version: 2,
      ...TEST,
      logger,
      fetch: fake(ANSWER).fetch,
    });
    expect((await off.assess("t", {}, CONTEXT)).reason).toBe("test-key");
    expect(events).toHaveLength(1);
    const on = recaptcha({
      version: 2,
      ...TEST,
      testMode: true,
      fetch: fake(ANSWER).fetch,
    });
    const passed = await on.assess("t", {}, CONTEXT);
    expect(passed.ok).toBe(true);
    expect(passed.testKey).toBe(true);
  });

  it("never satisfies v3, even in test mode: it answers no score", async () => {
    const provider = recaptcha({
      version: 3,
      ...TEST,
      testMode: true,
      fetch: fake(ANSWER).fetch,
    });
    expect((await provider.assess("t", {}, CONTEXT)).reason).toBe("score");
  });
});
