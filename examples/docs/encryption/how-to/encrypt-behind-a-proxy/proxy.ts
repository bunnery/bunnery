// A stand-in for your proxy. /v1/… outside is /… in
// the app, and /v1/orders gets a tenant in its query.
const app = "http://localhost:3000";

const server = Bun.serve({
  port: 4000,
  fetch(request) {
    const { pathname, search } = new URL(request.url);
    const path = pathname.replace(/^\/v1/, "");
    const rest = search.slice(1);
    let query = search;
    if (path === "/orders") query = `?tenant=a&${rest}`;
    return fetch(new Request(app + path + query, request));
  },
});

console.log(`Proxy on ${server.url}`);
