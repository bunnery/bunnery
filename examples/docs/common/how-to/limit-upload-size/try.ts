import { readdir } from "node:fs/promises";

const KB = 1024;
// A real 1 by 1 pixel PNG picture.
const PIXEL = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAf" +
    "FcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAA" +
    "AABJRU5ErkJggg==",
);

// The picture, padded to `size` bytes.
function png(name: string, size = KB) {
  const bytes = new Uint8Array(size);
  bytes.set(PIXEL);
  return new File([bytes], name, { type: "image/png" });
}

async function upload(label: string, files: File[]) {
  const form = new FormData();
  for (const file of files) form.append("photos", file);
  const url = "http://localhost:3000/photos";
  const init = { method: "POST", body: form };
  const answer = await fetch(url, init);
  const text = await answer.text();
  console.log(`${label}: ${answer.status} ${text}`);
}

await upload("two photos", [png("a.png"), png("b.png")]);
await upload("too big", [png("huge.png", 150 * KB)]);
const names = ["1.png", "2.png", "3.png", "4.png"];
const four = names.map((name) => png(name));
await upload("four photos", four);

// Text in a file named like a picture.
const fake = new File(["not a picture"], "cat.png", {
  type: "image/png",
});
await upload("renamed", [png("c.png"), fake]);

const kept = await readdir("uploads");
console.log(`files in uploads: ${kept.length}`);
