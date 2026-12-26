// A stand-in for the proxy in front of your app, which
// passes each request on to the app's own address.
const app = "http://localhost:3000";

const server = Bun.serve({
  port: 4000,
  fetch(request) {
    const { pathname, search } = new URL(request.url);
    const target = app + pathname + search;
    return fetch(new Request(target, request));
  },
});

console.log(`Proxy on ${server.url}`);
