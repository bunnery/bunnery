// Stands between the page and the server, as a proxy,
// a CDN or a log can: it reads all, and changes a cookie.
Bun.serve({
  port: 4000,
  async fetch(request) {
    const { method, headers } = request;
    const { pathname, search } = new URL(request.url);
    const address = pathname + search;
    const body = await request.bytes();
    const text = new TextDecoder().decode(body);
    console.log(`Saw: ${method} ${address}`);
    console.log(`Saw cookie: ${headers.get("cookie")}`);
    console.log(`Saw the card: ${text.includes("4242")}`);
    console.log(`Saw about ${body.length} bytes`);

    const changed = new Headers(headers);
    changed.set("cookie", "session=someone-else");
    const target = `http://localhost:3000${address}`;
    const init = { method, headers: changed, body };
    const response = await fetch(target, init);
    console.log(`Saw the reply: ${response.status}`);
    return response;
  },
});
console.log("Proxy on http://localhost:4000");
