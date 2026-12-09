import { BunHttpAdapter, compression } from "@bunnery/common";

const app = new BunHttpAdapter();

// Before the routes it covers.
app.use(compression());

app.get("/report", (req, res) => {
  res.send("All sales were good today. ".repeat(200));
});

const plain = await app.fetch("/report");
console.log("Not asked:", (await plain.bytes()).length, "bytes");

const zipped = await app.fetch("/report", {
  headers: { "Accept-Encoding": "gzip" },
});
const encoding = zipped.headers.get("Content-Encoding");
const size = (await zipped.bytes()).length;
// The exact size depends on the gzip your Bun version has.
const shown = size < 200 ? "under 200" : String(size);
console.log(`Asked for gzip: ${shown} bytes, ${encoding}`);
