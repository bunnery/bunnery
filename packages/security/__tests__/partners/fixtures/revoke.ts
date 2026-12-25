/**
 * A second process for the registry's test: it opens the same SQLite store
 * and switches the client named on its command line off, through a
 * registry of its own, then exits. `bun revoke.ts <path> <id> <revision>`.
 */
import process from "node:process";
import { partnerRegistry } from "../../../lib/partners/index";
import { sqliteStore } from "../../../lib/store/index";

const [path = "", id = "", revision = "0"] = process.argv.slice(2);
const store = sqliteStore({ path });
const registry = partnerRegistry({ store });
const client = await registry.clients(id);
if (client === undefined) {
  // eslint-disable-next-line no-console -- the parent test reads it
  console.error(`no client ${id}`);
  process.exit(2);
}
const written = await registry.put(
  { ...client, active: false },
  { ifRevision: Number(revision), by: "second-process", reason: "revoked" },
);
registry.close();
await store.close();
// eslint-disable-next-line no-console -- the parent test reads it
console.log(JSON.stringify(written));
process.exit(written.ok ? 0 : 1);
