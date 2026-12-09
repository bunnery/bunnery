/**
 * Bun.serve: a response built from an empty string is written with no
 * Content-Type, while a non-empty string gets `text/plain;charset=utf-8`.
 *
 *   bun docs/bun-bugs/empty-string-response-no-content-type.ts
 *
 * Prints the raw response head for a string body and an empty one, and an
 * empty one with the type set explicitly (the control). Exits 1 while the bug
 * is present (so it can gate a workaround removal), 0 once the empty body
 * carries the type.
 */
import net from "node:net";
import process from "node:process";

const bodies: Record<string, () => Response> = {
  'new Response("hello")': () => new Response("hello"),
  'new Response("")': () => new Response(""),
  'explicit Content-Type, "" (control)': () =>
    new Response("", { headers: { "content-type": "text/plain;charset=utf-8" } }),
};
const names = Object.keys(bodies);

const server = Bun.serve({
  port: 0,
  fetch: (request) =>
    bodies[names[Number(new URL(request.url).pathname.slice(1))]](),
});

/** The response head, lower-cased, for `GET /<index>`. */
function head(index: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(server.port!, "127.0.0.1");
    let data = "";
    socket.on("data", (chunk) => {
      data += chunk.toString();
    });
    socket.on("error", reject);
    socket.on("end", () => resolve(data.split("\r\n\r\n")[0].toLowerCase()));
    socket.write(`GET /${index} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
  });
}

console.log(`Bun ${Bun.version} (${Bun.revision})`);
const types: (string | undefined)[] = [];
for (const [index, name] of names.entries()) {
  const type = /^content-type: (.*)$/m.exec(await head(index))?.[1];
  types.push(type);
  console.log(`${name.padEnd(38)} content-type: ${type ?? "(none)"}`);
}
server.stop(true);

const present = types[0] !== undefined && types[1] === undefined;
console.log(present ? "BUG PRESENT" : "fixed");
process.exit(present ? 1 : 0);
