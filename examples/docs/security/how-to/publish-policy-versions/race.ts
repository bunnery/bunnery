import { sqliteStore } from "@bunnery/security/store";
import { z } from "zod";

// Two people publish at once, both from the same head.
const store = sqliteStore({ path: "security.sqlite" });
await store.connect();
const Head = z.object({ head: z.string() });
const stored = await store.get("policy", "shop");
const head = stored ? Head.parse(stored.doc).head : null;

const lists = [{ ip: "192.0.2.1", action: "block" }];
const hers = { lists };
const [ada, grace] = await Promise.all([
  store.appendVersion("shop", { id: "ada-1", policy: {} }, head),
  store.appendVersion("shop", { id: "grace-1", policy: hers }, head),
]);
console.log(`Ada: ${ada.ok ? "published" : "refused"}`);
console.log(`Grace: ${grace.ok ? "published" : "refused"}`);
await store.close();
