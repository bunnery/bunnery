import { createEncryptor } from "@bunnery/encryption";
import { createDecryptor } from "@bunnery/encryption/server";

// Bun reads both lines from .env as it starts.
const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS ?? "";
const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY ?? "";

// A missing, damaged or swapped key throws here.
const decryptor = createDecryptor({ keys });
const encryptor = createEncryptor({ publicKeys });

const purpose = "test";
const value = "hello";
const sealed = await encryptor.encrypt(value, { purpose });
const opened = await decryptor.decrypt(sealed, { purpose });

const [key] = decryptor.stats();
console.log("Key id:", key?.id);
console.log("Pair works:", opened === value);
