import { requestSecurity } from "@kingsleyweb/bun-security/http";
import { withSecurity } from "@kingsleyweb/bun-security/serve";
import { security } from "./security";

// What the login form sends.
interface Login {
  username: string;
  password: string;
}

// The accounts, and their passwords. A real app keeps
// these in a database, hashed.
const accounts: Record<string, string> = {
  ada: "correct horse",
  bob: "battery staple",
};

async function routes(request: Request) {
  const { pathname } = new URL(request.url);
  if (request.method === "POST" && pathname === "/login") {
    const login = (await request.json()) as Login;
    if (accounts[login.username] === login.password) {
      return new Response(`Welcome, ${login.username}!\n`);
    }
    const status = 401;
    return new Response("Wrong password\n", { status });
  }
  const visitor = requestSecurity(request)?.facts?.client;
  return new Response(`Hello, ${visitor}\n`);
}

export const handler = withSecurity(security, routes, {
  trustProxy: "loopback",
});
