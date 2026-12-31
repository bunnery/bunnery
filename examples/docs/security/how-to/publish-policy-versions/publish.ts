import { sqliteStore } from "@bunnery/security/store";
import { z } from "zod";

// `bun publish.ts v2 203.0.113.7 198.51.100.9`: publishes
// version v2 of the shop's policy, blocking those addresses.
const [id = "v1", ...addresses] = Bun.argv.slice(2);
const lists = addresses.map((ip) => ({ ip, action: "block" }));

const store = sqliteStore({ path: "security.sqlite" });
await store.connect();

// The version in force now, which this one replaces.
const Head = z.object({ head: z.string() });
const stored = await store.get("policy", "shop");
const head = stored ? Head.parse(stored.doc).head : null;

const result = await store.appendVersion(
  "shop",
  { id, policy: { lists }, createdBy: "ada" },
  head,
);
console.log(result.ok ? `Published ${id}` : "Refused");
await store.close();
