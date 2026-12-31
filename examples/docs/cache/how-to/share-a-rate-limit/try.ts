// Two servers behind one address, as a load balancer would
// share them out: each request goes to the next one.
const servers = ["http://localhost:3000", "http://localhost:4000"];

for (const path of ["/shared", "/local"]) {
  const statuses: number[] = [];
  for (let request = 0; request < 8; request += 1) {
    const server = servers[request % servers.length];
    const response = await fetch(`${server}${path}`);
    statuses.push(response.status);
  }
  const through = statuses.filter((status) => status === 200).length;
  console.log(`${path}: ${through} of 8 let through`);
  console.log(`  ${statuses.join(" ")}`);
}
