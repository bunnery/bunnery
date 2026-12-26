import { mkdirSync } from "node:fs";
import { relative } from "node:path";
import { testCa } from "@bunnery/common/mtls/testing";

mkdirSync("certs", { recursive: true });
const ca = testCa({ name: "dev-ca", dir: "certs" });
const server = ca.server(); // for localhost and 127.0.0.1

const here = (path: string) => relative(".", path);
console.log("Certificate:", here(server.certPath));
console.log("Key:", here(server.keyPath));
console.log("Authority:", here(ca.certPath));
