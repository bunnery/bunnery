// Answers the way Turnstile's siteverify does, so you can
// try the server with no account. Never in production.
const hostname = "localhost";
let calls = 0;

const server = Bun.serve({
  port: 4000,
  async fetch(request) {
    calls += 1;
    const form = new URLSearchParams(await request.text());
    const token = form.get("response") ?? "";
    console.log(`Call ${calls}: ${token}`);
    // "down" plays Cloudflare having an outage.
    if (token === "down") {
      return new Response(null, { status: 500 });
    }
    return Response.json({ success: true, hostname });
  },
});

console.log(`Stand-in on ${server.url}`);
