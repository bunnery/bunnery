/**
 * The CAPTCHA conformance kit's negative control: Turnstile wrapped so it
 * passes every host and forgets every token. Run by
 * `__tests__/challenge/conformance.test.ts` in a child `bun test`, which must
 * fail; not a test file of its own.
 */
import { turnstile } from "../../lib/challenge/captcha";
import { runCaptchaProviderConformance } from "../../lib/testing/captchaConformance";

runCaptchaProviderConformance("broken", {
  id: "turnstile",
  protocol: "turnstile",
  make: ({ verifyUrl, timeoutMs }) => {
    let n = 0;
    const real = () =>
      turnstile({ siteKey: "k", secret: "s", verifyUrl, timeoutMs });
    const base = real();
    return {
      ...base,
      // A fresh provider per call: no replay cache. Every host passes.
      assess: async (token, expect, context) =>
        real().assess(
          token,
          { ...expect, hostnames: ["evil.test", "localhost"] },
          { ...context, hostname: `h${n++}` },
        ),
    };
  },
});
