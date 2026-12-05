import { withAuth } from "@kingsleyweb/bun-auth/serve";
import { auth } from "./auth";

async function app(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/") return new Response("Welcome!");

  // Signed-in people only.
  const found = await auth.api.getSession({
    headers: request.headers,
  });
  if (!found) return new Response(null, { status: 401 });
  return new Response(`Your account: ${found.user.email}`);
}

const server = Bun.serve({
  port: 3000,
  fetch: withAuth(auth, app),
});
console.log(`Listening on ${server.url}`);
