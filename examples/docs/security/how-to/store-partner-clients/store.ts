import { sealedFields } from "@bunnery/security/sealing";
import { sqliteStore } from "@bunnery/security/store";

// One SQLite file every server on this machine opens. With
// servers on several machines, use postgresStore.
export function openStore() {
  const key = { id: "2027-01", key: Bun.env.STORE_KEY! };
  // Seals the signing secrets before they are written.
  const codec = sealedFields({ keys: [key] });
  return sqliteStore({ path: "security.sqlite", codec });
}
