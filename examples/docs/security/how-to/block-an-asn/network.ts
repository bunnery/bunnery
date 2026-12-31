import { ipIntel } from "@bunnery/security/intel";

// Prints the network of each address given.
const intel = await ipIntel({ databases: ["asn.mmdb"] });

for (const address of Bun.argv.slice(2)) {
  const { asn, asOrganization } = intel.lookup(address);
  const name = `AS${asn} ${asOrganization}`;
  const network = asn === undefined ? "none" : name;
  console.log(`${address}: ${network}`);
}
