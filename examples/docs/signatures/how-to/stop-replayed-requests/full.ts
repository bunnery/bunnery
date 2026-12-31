import { memoryReplayStore } from "@bunnery/signatures/server";

// A store for one process, with room for two nonces.
const store = memoryReplayStore({ max: 2 });
const minute = 60_000;
const claim = (id: string) => store.claim(id, minute);

console.log("First:", await claim("sig:a:1"));
console.log("Second:", await claim("sig:a:2"));
console.log("Again:", await claim("sig:a:1"));
try {
  await claim("sig:a:3");
} catch (error) {
  if (!(error instanceof Error)) throw error;
  console.log("Third:", error.message);
}
