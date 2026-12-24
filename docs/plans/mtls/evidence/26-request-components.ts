// Probe 26: what Bun.serve gives a verifier to rebuild RFC 9421 components
// from, over a raw HTTP/1.1 socket (so nothing in a client tidies the request):
// - req.url when the Host header names the public host (a proxy in front);
// - a field sent twice, and with surrounding whitespace (RFC 9421 §2.1 wants
//   the values joined with ", " and trimmed);
// - the path and query as sent: percent-encoding, a trailing slash, "..",
//   and query order (the production integration's most common failure).
import { connect } from "bun";

const server = Bun.serve({
  port: 0,
  fetch(req) {
    const url = new URL(req.url);
    return Response.json({
      url: req.url,
      host: req.headers.get("host"),
      pathname: url.pathname,
      search: url.search,
      xa: req.headers.get("x-a"),
      xb: req.headers.get("x-b"),
    });
  },
});

async function raw(lines: string[]): Promise<unknown> {
  const { promise, resolve } = Promise.withResolvers<string>();
  let data = "";
  const socket = await connect({
    hostname: "127.0.0.1",
    port: server.port!,
    socket: {
      data(_s, chunk) { data += new TextDecoder().decode(chunk); if (data.includes("}")) resolve(data); },
      close() { resolve(data); },
    },
  });
  socket.write(lines.join("\r\n") + "\r\n\r\n");
  const text = await promise;
  socket.end();
  return JSON.parse(text.slice(text.indexOf("{")));
}

console.log("Host names the public host:", JSON.stringify(await raw(["GET /orders?b=2&a=1 HTTP/1.1", "Host: api.example.test", "Connection: close"])));
console.log("Host with a port and capitals:", JSON.stringify(await raw(["GET /orders HTTP/1.1", "Host: API.Example.TEST:8443", "Connection: close"])));
console.log("a field twice, and padded:", JSON.stringify(await raw(["GET / HTTP/1.1", "Host: x", "X-A: one", "X-A: two", "X-B:    padded   ", "Connection: close"])));
console.log("percent-encoding, trailing slash:", JSON.stringify(await raw(["GET /a%2Fb/c%7e/?q=%41 HTTP/1.1", "Host: x", "Connection: close"])));
console.log("dot segments:", JSON.stringify(await raw(["GET /a/./b/../c HTTP/1.1", "Host: x", "Connection: close"])));
server.stop(true);
