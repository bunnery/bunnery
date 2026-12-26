import { generateEncryptionKeys } from "@bunnery/encryption/server";

// A stand-in for your secret manager. It holds the
// private keys, the newest first, and counts each read.
const pairs = [generateEncryptionKeys({ id: "2027" })];
let reads = 0;

const server = Bun.serve({
  port: 4000,
  routes: {
    "/private-keys": () => {
      reads += 1;
      const keys = pairs.map((pair) => pair.privateKey);
      return new Response(keys.join(","));
    },
    // For this guide: a real page has its key built in.
    "/public-key": () => new Response(pairs[0]?.publicKey),
    "/reads": () => new Response(String(reads)),
    // A new pair, in front of the old one.
    "/rotate": {
      POST: () => {
        const pair = generateEncryptionKeys({ id: "2028" });
        pairs.unshift(pair);
        return new Response("Added key 2028");
      },
    },
  },
});

console.log(`Secret store on ${server.url}`);
