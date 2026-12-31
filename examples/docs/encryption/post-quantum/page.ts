import {
  createEncryptor,
  EncryptionUnsupportedError,
} from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const purpose = "note";
const value = "hello";

const base = "http://localhost:3000";

const send = async (path: string, note: string) => {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ note }),
  });
  console.log(`${path}: ${response.status}`);
};

// Bun has ML-KEM, as Chrome does from version 155.
const both = await encryptor.encrypt(value, { purpose });
console.log("With ML-KEM:", both.length, "characters");
await send("/notes", both);
await send("/strict", both);

// Act as a browser without ML-KEM, such as Safari.
// Leave this line out of your page.
Reflect.set(crypto.subtle, "encapsulateBits", undefined);

const classic = await encryptor.encrypt(value, { purpose });
console.log("Without:", classic.length, "characters");
await send("/notes", classic);
await send("/strict", classic);

// An encryptor that requires it sends nothing.
const strict = createEncryptor({
  publicKeys,
  requirePostQuantum: true,
});
try {
  await strict.encrypt(value, { purpose });
} catch (error) {
  if (error instanceof EncryptionUnsupportedError)
    console.log("Not encrypted:", error.reason);
}

const stats = await fetch(`${base}/stats`);
console.log(await stats.json());
