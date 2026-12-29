import { mountSecurityUi } from "@bunnery/ui/security/mount";

// Your app's token. A real one comes from your sign-in.
function token(): string {
  return "demo-token-not-a-real-secret";
}

// Every call the dashboard makes comes through here: its
// reads, its changes and its live stream.
let calls = 0;
async function tracedFetch(url: string, init: RequestInit) {
  calls += 1;
  const headers = new Headers(init.headers);
  headers.set("x-trace-id", `dashboard-${calls}`);
  const response = await fetch(url, { ...init, headers });
  console.debug(`${init.method ?? "GET"} ${url}: ${response.status}`);
  return response;
}

const content = document.getElementById("content");
if (content === null) throw new Error("No #content element");

mountSecurityUi(content, {
  apiBase: "/admin/security-api",
  basePath: "/admin/security",
  // Added to every call: read again for each one.
  headers: () => ({ authorization: `Bearer ${token()}` }),
  credentials: "omit", // no cookies: the token is the sign-in
  csrfHeader: "x-bun-security-csrf", // the API's, the default
  fetch: tracedFetch,
});
