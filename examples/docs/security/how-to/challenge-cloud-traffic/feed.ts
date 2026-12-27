// A stand-in for a cloud provider's published ranges, in
// the shape of AWS's ip-ranges.json. Never in production.
const prefixes = [
  { ip_prefix: "203.0.113.0/24", service: "EC2" },
  { ip_prefix: "192.0.2.0/24", service: "EC2" },
];

const server = Bun.serve({
  port: 4000,
  fetch: () => Response.json({ prefixes }),
});

console.log(`Feed on ${server.url}`);
