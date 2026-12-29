import { createSecurity } from "@bunnery/security";
import { captchaProviders, turnstile } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

// Your app, made by a function: a test hands it the
// stand-in's address, production hands it nothing.
export function signupServer(verifyUrl?: string) {
  const env = Bun.env;
  const security = createSecurity({
    policy: {
      captcha: {
        rules: [
          {
            id: "signup",
            when: { path: { equals: "/signup" } },
            provider: "turnstile",
          },
        ],
      },
    },
    captcha: captchaProviders({
      turnstile: turnstile({
        siteKey: env.TURNSTILE_SITE_KEY ?? "replace-me",
        secret: env.TURNSTILE_SECRET ?? "replace-me",
        verifyUrl,
        // How long to wait for Cloudflare's answer.
        timeoutMs: 500,
      }),
    }),
  });
  const signUp = () => new Response("Signed up!");
  const options = { captcha: { body: true } };
  return Bun.serve({
    port: 0,
    fetch: withSecurity(security, signUp, options),
  });
}
