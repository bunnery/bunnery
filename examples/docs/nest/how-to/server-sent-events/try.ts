import process from "node:process";

const url = "http://localhost:3000/events/ticks";
const response = await fetch(url);
console.log(response.headers.get("content-type"));

// Each event arrives as soon as the server sends it.
const text = response.body!.pipeThrough(new TextDecoderStream());
for await (const piece of text) {
  process.stdout.write(piece);
}
console.log("The stream ended.");
