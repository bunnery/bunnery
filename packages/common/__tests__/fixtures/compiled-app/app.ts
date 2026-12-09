/**
 * A small app for `compile.test.ts`, built with `bun build --compile` (and
 * `--aot`) and run away from any `node_modules`: it serves a route and a
 * multipart upload on port 0, calls both over loopback and prints what came
 * back as one JSON line, with the deprecated `routeModulePath`.
 */
import process from "node:process";
import {
  BunHttpAdapter,
  handleMultipartSingleFile,
  routeModulePath,
  transformUploadOptions,
} from "../../../lib/index";

const adapter = new BunHttpAdapter(0);
const uploads = transformUploadOptions({ storageType: "memory" });
adapter.get("/hello/:name", (req, res) => {
  res.send(`hello ${req.params.name}`);
});
adapter.post("/upload", async (req, res) => {
  const { body, file } = await handleMultipartSingleFile(req, "file", uploads);
  res.json({ field: (body as { field?: string }).field, size: file?.size });
});

const server = await adapter.listen(0);
const base = `http://127.0.0.1:${server.port}`;
const hello = await (await fetch(`${base}/hello/ada`)).text();
const form = new FormData();
form.set("field", "v");
form.set("file", new File(["x".repeat(1024)], "a.bin"));
const upload: unknown = await (
  await fetch(`${base}/upload`, { method: "POST", body: form })
).json();
console.log(JSON.stringify({ hello, upload, routeModulePath }));
await adapter.close();
process.exit(0);
