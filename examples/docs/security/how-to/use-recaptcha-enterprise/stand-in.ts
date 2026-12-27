import { z } from "zod";

// Answers the way Google's assessments API does, so you
// can try the server with no account. Never in production.
const Assessment = z.object({
  event: z.object({
    token: z.string(),
    expectedAction: z.string().optional(),
  }),
});

// What Google says about each made-up token.
const tokens: Record<string, [string, number, string?]> = {
  person: ["login", 0.9],
  bot: ["login", 0.1, "AUTOMATION"],
  other: ["checkout", 0.9],
  expired: ["login", 0, "EXPIRED"],
};

function assess(token: string) {
  const [action, score, reason] = tokens[token] ?? ["", 0];
  const valid = token in tokens && reason !== "EXPIRED";
  return {
    tokenProperties: {
      valid,
      invalidReason: valid ? undefined : (reason ?? "MALFORMED"),
      hostname: "localhost",
      action,
    },
    riskAnalysis: {
      score,
      reasons: valid && reason ? [reason] : [],
    },
  };
}

const server = Bun.serve({
  port: 4000,
  async fetch(request) {
    // The API key arrives in a header, never in the URL.
    const key = request.headers.get("x-goog-api-key");
    if (key !== "replace-me-with-your-api-key") {
      const error = { code: 403, status: "PERMISSION_DENIED" };
      return Response.json({ error }, { status: 403 });
    }
    const { event } = Assessment.parse(await request.json());
    return Response.json(assess(event.token));
  },
});

console.log(`Stand-in on ${server.url}`);
