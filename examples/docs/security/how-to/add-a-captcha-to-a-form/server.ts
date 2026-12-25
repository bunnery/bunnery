import { createSecurity } from "@bunnery/security";
import { captchaProviders, powChallenge } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          id: "signup",
          when: { path: { equals: "/signup" } },
          provider: "pow",
        },
      ],
    },
  },
  captcha: captchaProviders({
    pow: powChallenge({
      secret: "replace-me-with-32-random-characters",
    }),
  }),
});

async function signup(request: Request) {
  const form = await request.formData();
  const email = String(form.get("email"));
  return new Response(`Welcome, ${email}!`);
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, signup, {
    captcha: { body: true },
  }),
});

console.log(`Listening on ${server.url}`);
