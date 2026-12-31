// Answers the way hCaptcha's siteverify does, so you can
// try the server with no account. Never in production.
const pass = { success: true, hostname: "localhost" };

const answers: Record<string, object> = {
  "free-1": pass,
  "free-2": pass,
  // Enterprise answers: a risk score, 0 safe and 1 a bot.
  safe: { ...pass, score: 0.1 },
  risky: { ...pass, score: 0.8 },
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
