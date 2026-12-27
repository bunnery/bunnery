import { sealedFields } from "@bunnery/security/sealing";
import { sqliteStore } from "@bunnery/security/store";

// Each key has an id, which is stored beside what it seals.
export const october = {
  id: "2026-10",
  key: Bun.env.STORE_KEY_2026_10!,
};
export const november = {
  id: "2026-11",
  key: Bun.env.STORE_KEY_2026_11!,
};

type Key = typeof october;

// The key ring: the first key seals, and every key opens
// what it sealed.
export const ring = (keys: Key[]) => sealedFields({ keys });

export function openStore(codec: ReturnType<typeof ring>) {
  return sqliteStore({ path: "security.sqlite", codec });
}
