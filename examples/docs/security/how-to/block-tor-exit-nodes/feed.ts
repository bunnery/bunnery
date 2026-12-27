// A stand-in for the Tor Project's exit list: one address
// a line, 150 of them. Never in production.
const address = (i: number) => `192.0.2.${i + 1}`;
const count = { length: 150 };
const exits = Array.from(count, (_, i) => address(i));
const list = `${exits.join("\n")}\n`;

const server = Bun.serve({
  port: 4000,
  fetch: () => new Response(list),
});

console.log(`Exit list on ${server.url}`);
