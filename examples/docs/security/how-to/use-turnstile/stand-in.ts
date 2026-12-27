// Answers the way Cloudflare's siteverify does, so you
// can try the server with no account. Never in production.
const answers: Record<string, object> = {
  "good-token": {
    success: true,
    hostname: "localhost",
    action: "signup",
  },
  "other-site": {
    success: true,
    hostname: "example.com",
    action: "signup",
  },
  "other-action": {
    success: true,
    hostname: "localhost",
    action: "login",
  },
};

const refused = {
  success: false,
  "error-codes": ["invalid-input-response"],
};

const server = Bun.serve({
  port: 4000,
  async fetch(request) {
    const form = await request.formData();
    const value = form.get("response");
    const token = typeof value === "string" ? value : "";
    return Response.json(answers[token] ?? refused);
  },
});

console.log(`Stand-in on ${server.url}`);
