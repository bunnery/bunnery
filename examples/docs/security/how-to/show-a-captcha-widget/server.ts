import { createSecurity } from "@bunnery/security";
import { captchaProviders, turnstile } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          id: "feedback",
          when: { path: { equals: "/feedback" } },
          provider: "turnstile",
        },
      ],
    },
  },
  captcha: captchaProviders({
    // Cloudflare's test keys: every token passes.
    turnstile: turnstile({
      siteKey: "1x00000000000000000000AA",
      secret: "1x0000000000000000000000000000000AA",
      testMode: true,
    }),
  }),
});

// The page's script, bundled for the browser once.
const built = await Bun.build({
  entrypoints: ["./page.ts"],
  minify: true,
});
const script = await built.outputs[0].text();

// Turnstile's own address, for the page's policy.
const cf = "https://challenges.cloudflare.com";

function page() {
  const nonce = crypto.randomUUID();
  const policy = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' ${cf}`,
    `frame-src ${cf}`,
    `connect-src 'self' ${cf}`,
    "form-action 'self'",
  ].join("; ");
  const html = `<!doctype html>
<meta name="csp-nonce" content="${nonce}">
<title>Feedback</title>
<form id="feedback" method="post" action="/feedback">
  <label>Feedback <textarea name="text"></textarea></label>
  <button>Send</button>
</form>
<script type="module" nonce="${nonce}">${script}</script>`;
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": policy,
  };
  return new Response(html, { headers });
}

function app(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/") return page();
  return new Response("Thanks for your feedback!\n");
}

const server = Bun.serve({
  port: 3000,
  // body: true reads the token from a form's fields.
  fetch: withSecurity(security, app, { captcha: { body: true } }),
});

console.log(`Listening on ${server.url}`);
