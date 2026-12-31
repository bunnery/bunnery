import { withAuth } from "@bunnery/auth/serve";
import { auth } from "./auth";

async function app(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/") return new Response("Welcome!");
  if (pathname !== "/me") {
    return new Response("Not found", { status: 404 });
  }

  // The session, read in this process: no HTTP call.
  const found = await auth.api.getSession({
    headers: request.headers,
  });
  if (!found) return new Response(null, { status: 401 });
  return Response.json({
    email: found.user.email,
    address: found.session.ipAddress,
  });
}

const server = Bun.serve({
  port: 3000,
  hostname: "127.0.0.1",
  fetch: withAuth(auth, app),
});
console.log(`Listening on ${server.url}`);
