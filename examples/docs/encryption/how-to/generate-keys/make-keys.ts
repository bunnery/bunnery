import { generateEncryptionKeys } from "@bunnery/encryption/server";

const environments = ["staging", "production"];

for (const name of environments) {
  const id = `${name}-2027`;
  const pair = generateEncryptionKeys({ id });

  // The public key is no secret: the page's build reads it.
  const file = `${name}.public-key`;
  await Bun.write(file, pair.publicKey);

  // Hand pair.privateKey to this environment's secret
  // store here. Never print it, and never log it.
  console.log(`${pair.id}: public key in ${file}`);
}
