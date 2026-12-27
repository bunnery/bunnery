import { resealStore, SealedFieldError } from "@bunnery/security/sealing";
import { november, october, openStore, ring } from "./store";

// The store as your servers now open it: November first,
// so it seals from now on, and October still opens.
const store = openStore(ring([november, october]));

// A ring in the wrong order would seal under October.
// resealStore refuses it before it writes anything.
try {
  await resealStore(store, ring([october, november]));
} catch (error) {
  if (!(error instanceof Error)) throw error;
  console.log(`Refused: ${error.message}`);
}

// This script's own codec, from the same keys in the same
// order: it reseals what is still under October.
const result = await resealStore(store, ring([november, october]));
console.log("Resealed:", result.resealed);
await store.close();

// November alone opens everything now.
async function readWith(name: string, key: typeof october) {
  const reader = openStore(ring([key]));
  try {
    await reader.get("alertChannel", "on-call");
    console.log(`${name} alone: opened`);
  } catch (error) {
    if (!(error instanceof SealedFieldError)) throw error;
    console.log(`${name} alone: ${error.reason}`);
  } finally {
    await reader.close();
  }
}
await readWith("November", november);
await readWith("October", october);
