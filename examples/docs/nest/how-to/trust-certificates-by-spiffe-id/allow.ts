// Adds a certificate to the registry: bun allow.ts reports
import { thumbprintOf } from "@bunnery/common/mtls";
import { Registry } from "./partners.interface";

const name = Bun.argv[2];
if (name === undefined)
  throw new TypeError("name a certificate: bun allow.ts reports");
const thumbprint = thumbprintOf(await Bun.file(`certs/${name}.pem`).text());
const registry = Registry.parse(await Bun.file("partners.json").json());
await Bun.write(
  "partners.json",
  JSON.stringify({ invoices: [...registry.invoices, thumbprint] }),
);
console.log(`${name} may read invoices`);
