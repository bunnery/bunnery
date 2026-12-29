import { brotliCompressSync } from "node:zlib";
import { app } from "./server";

const values = Array.from({ length: 2_000 }, (_, i) => i % 50);
const json = JSON.stringify({ sensor: "oven-1", values });

async function send(coding: string, body: string | Uint8Array) {
  const headers = {
    "Content-Type": "application/json",
    "Content-Encoding": coding,
  };
  const init = { method: "POST", headers, body };
  const answer = await app.fetch("/readings", init);
  const reply = await answer.text();
  console.log(coding.padEnd(8), answer.status, reply);
}

await send("identity", json);
await send("gzip", Bun.gzipSync(json));
await send("br", brotliCompressSync(json));
await send("zstd", Bun.zstdCompressSync(json));
await send("deflate", Bun.deflateSync(json));

// 10 MB of spaces packs into about 10 kilobytes.
const spaces = new Uint8Array(10_000_000).fill(32);
const bomb = Bun.gzipSync(spaces);
await send("gzip", bomb);
