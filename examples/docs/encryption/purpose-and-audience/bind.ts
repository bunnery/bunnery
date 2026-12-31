import { createEncryptor } from "@bunnery/encryption";
import type { Decryptor } from "@bunnery/encryption/server";
import { createDecryptor, DecryptionError } from "@bunnery/encryption/server";

// One key pair here, to show the audience alone is enough.
const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;

// Both sides of one environment name the same audience.
function environment(audience: string) {
  return {
    encryptor: createEncryptor({ publicKeys, audience }),
    decryptor: createDecryptor({ keys, audience }),
  };
}
const production = environment("shop-production");
const staging = environment("shop-staging");

// Production's page seals a card number.
const card = "4242 4242 4242 4242";
const asCard = { purpose: "card" };
const { encryptor } = production;
const sealed = await encryptor.encrypt(card, asCard);

// Opens a value, or says why it was refused.
async function open(where: Decryptor, purpose: string) {
  try {
    return await where.decrypt(sealed, { purpose });
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    return `refused, ${error.code}`;
  }
}

const prod = production.decryptor;
const stage = staging.decryptor;
const opened = await open(prod, "card");
console.log("Production:", opened);
console.log("Staging:", await open(stage, "card"));
console.log("As a PIN:", await open(prod, "pin"));
