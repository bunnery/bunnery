// Answers the way Friendly Captcha's siteverify does,
// so you can try the server with no account.
// Never in production.
import { z } from "zod";

const Token = z.object({ response: z.string() });
const apiKey = "replace-me";
const challenge = { origin: "http://localhost" };
const pass = { success: true, data: { challenge } };

function refused(status: number, code: string) {
  const error = { error_code: code };
  const body = { success: false, error };
  return Response.json(body, { status });
}

const server = Bun.serve({
  port: 4000,
  async fetch(request) {
    if (request.headers.get("x-api-key") !== apiKey) {
      return refused(401, "auth_invalid");
    }
    const { response } = Token.parse(await request.json());
    if (response === "down") {
      return new Response(null, { status: 503 });
    }
    if (response === "solved") return Response.json(pass);
    return refused(200, "response_invalid");
  },
});

console.log(`Stand-in on ${server.url}`);
