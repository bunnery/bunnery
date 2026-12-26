// Stands in for Cloudflare's token check while you try
// the app: it passes any token that starts "test-".
interface Check {
  response?: string;
}

const server = Bun.serve({
  port: 4000,
  async fetch(request) {
    const form = await request.formData();
    const check: Check = Object.fromEntries(form);
    const success = check.response?.startsWith("test-");
    return Response.json({ success, hostname: "localhost" });
  },
});

console.log(`Stand-in for Turnstile on ${server.url}`);
