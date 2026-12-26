// A stand-in for an AI crawler's published address list,
// in the usual JSON shape. Never in production.
const list = {
  prefixes: [{ ipv4Prefix: "198.51.100.0/24" }],
};

const server = Bun.serve({
  port: 4000,
  fetch: () => Response.json(list),
});

console.log(`Address list on ${server.url}`);
