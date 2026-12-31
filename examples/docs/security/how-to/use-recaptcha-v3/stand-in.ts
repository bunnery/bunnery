// Answers the way Google's siteverify does, so you can
// try the server with no account. Never in production.
const login = { hostname: "localhost", action: "login" };

const answers: Record<string, object> = {
  person: { success: true, score: 0.9, ...login },
  doubtful: { success: true, score: 0.5, ...login },
  bot: { success: true, score: 0.1, ...login },
  ticked: { success: true, hostname: "localhost" },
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
