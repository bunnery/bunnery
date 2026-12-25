/**
 * Every hosted provider passes the CAPTCHA provider conformance kit
 * (`@bunnery/security/testing`), over its fake verifier; and the kit fails a
 * provider that skips a check (the negative control, run in a child
 * `bun test`).
 */
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { hcaptcha, turnstile } from "../../lib/challenge/captcha";
import { friendlyCaptcha } from "../../lib/challenge/friendlyCaptcha";
import { recaptcha } from "../../lib/challenge/recaptcha";
import { recaptchaEnterprise } from "../../lib/challenge/recaptchaEnterprise";
import { runCaptchaProviderConformance } from "../../lib/testing/captchaConformance";

runCaptchaProviderConformance("turnstile", {
  protocol: "turnstile",
  make: ({ verifyUrl, timeoutMs }) =>
    turnstile({ siteKey: "k", secret: "s", verifyUrl, timeoutMs }),
});

runCaptchaProviderConformance("hcaptcha", {
  protocol: "hcaptcha",
  make: ({ verifyUrl, timeoutMs }) =>
    hcaptcha({ siteKey: "k", secret: "s", verifyUrl, timeoutMs }),
});

runCaptchaProviderConformance("recaptcha v2", {
  id: "recaptcha",
  protocol: "recaptcha",
  make: ({ verifyUrl, timeoutMs }) =>
    recaptcha({ version: 2, siteKey: "k", secret: "s", verifyUrl, timeoutMs }),
});

runCaptchaProviderConformance("recaptcha v3", {
  id: "recaptcha",
  protocol: "recaptcha",
  make: ({ verifyUrl, timeoutMs }) =>
    recaptcha({ version: 3, siteKey: "k", secret: "s", verifyUrl, timeoutMs }),
});

runCaptchaProviderConformance("recaptcha enterprise (API key)", {
  id: "recaptcha-enterprise",
  protocol: "recaptcha-enterprise",
  make: ({ verifyUrl, timeoutMs }) =>
    recaptchaEnterprise({
      siteKey: "k",
      project: "demo-project",
      apiKey: "demo-key-not-a-real-secret",
      verifyUrl,
      timeoutMs,
    }),
});

runCaptchaProviderConformance("recaptcha enterprise (token source)", {
  id: "recaptcha-enterprise",
  protocol: "recaptcha-enterprise",
  make: ({ verifyUrl, timeoutMs }) =>
    recaptchaEnterprise({
      siteKey: "k",
      project: "demo-project",
      token: () => Promise.resolve("demo-access-token"),
      size: "normal",
      verifyUrl,
      timeoutMs,
    }),
});

runCaptchaProviderConformance("friendly captcha", {
  id: "friendly-captcha",
  protocol: "friendly-captcha",
  make: ({ verifyUrl, timeoutMs }) =>
    friendlyCaptcha({
      siteKey: "k",
      apiKey: "demo-key-not-a-real-secret",
      verifyUrl,
      timeoutMs,
    }),
});

describe("the kit's negative control", () => {
  it("fails a provider that skips the host check and the replay cache", async () => {
    const child = Bun.spawn(
      [
        process.execPath,
        "test",
        join(
          import.meta.dir,
          "..",
          "fixtures",
          "captcha-broken.conformance.ts",
        ),
      ],
      {
        cwd: join(import.meta.dir, "..", ".."),
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const output = out + err;
    expect(code).not.toBe(0);
    expect(output).toContain("(fail)");
    expect(output).toContain("refuses a token solved on another host");
    expect(output).toContain("judges a token once");
    // Every other case still passes: the kit names what broke.
    expect(output).toMatch(/\b6 pass\b/);
    expect(output).toMatch(/\b2 fail\b/);
  }, 30_000);
});
