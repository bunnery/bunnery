import { createSecurity, isTrapFilled, trapField } from "@bunnery/security";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({ policy: {} });
const trap = trapField({ name: "website" });

// The page, with the hidden field in the form.
const page = `<form method="post" action="/signup">
  <label>E-mail <input name="email" type="email"></label>
  ${trap.html}
  <button>Sign up</button>
</form>`;

async function app(request: Request) {
  if (request.method === "GET") {
    const headers = { "Content-Type": "text/html" };
    return new Response(page, { headers });
  }
  // A form posts its fields URL-encoded.
  const form = new URLSearchParams(await request.text());
  if (isTrapFilled(form, trap.name)) {
    const facts = requestSecurity(request)?.facts;
    if (facts) await security.signal(facts, "trap.filled");
    return new Response("Could not sign you up\n", {
      status: 400,
    });
  }
  return new Response("Signed up!\n");
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, { trustProxy: "loopback" }),
});

console.log(`Listening on ${server.url}`);
