// A stand-in for the Tor Project's exit list: one address
// a line, 150 of them. `POST /break` makes it fail.
const address = (i: number) => `192.0.2.${i + 1}`;
const count = { length: 150 };
const exits = Array.from(count, (_, i) => address(i));
const list = `${exits.join("\n")}\n`;
let broken = false;

const server = Bun.serve({
  port: 4000,
  fetch(request) {
    if (request.method === "POST") broken = true;
    if (broken) return new Response("down", { status: 500 });
    return new Response(list);
  },
});

console.log(`Exit list on ${server.url}`);
