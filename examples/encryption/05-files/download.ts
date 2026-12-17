/**
 * Downloading a file. Whatever a route answers it with — `res.download()`, a
 * `Blob`, a `Bun.file()`, a stream — the page gets it whole, with its type and
 * its name.
 *
 * ```bash
 * bun 05-files/download.ts
 * ```
 *
 * - **The file's name is hidden too**: `Content-Disposition` travels inside the
 *   encrypted reply, and `encryptedFetch` puts it back. From another origin it
 *   needs no `Access-Control-Expose-Headers`.
 * - A link or an `<img>` cannot decrypt. In a page, make an address for what
 *   was opened:
 *
 *   ```ts
 *   const link = document.createElement("a");
 *   link.href = URL.createObjectURL(await response.blob());
 *   link.download = "report.txt";
 *   link.click();
 *   ```
 * - A download cannot be resumed: `Range` is removed from the request.
 */
import { BunRouter } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, decryptor, keys, serve } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("Downloading a file");

const folder = await mkdtemp(join(tmpdir(), "encryption-download-"));
const text = "marker-of-a-report\n".repeat(10_000); // a few records of 64 KiB
await Bun.write(join(folder, "report.txt"), text);

const routes = new BunRouter();
routes.get("/report", (_req, res) => {
  void res.download(join(folder, "report.txt"), "marker-of-a-name.txt");
});
routes.get("/blob", (_req, res) => {
  res.send(new Blob([text], { type: "text/csv" }));
});
const app = createApp();
app.use("/plain", routes);
app.use("/api", encryptedRoute(decryptor), routes);
const { proxy, close } = await serve(app);
const secureFetch = encryptedFetch(
  createEncryptor({ publicKeys: keys.publicKey }),
);
/**
 * The type of what was downloaded. In a page, `(await response.blob()).type`
 * says it too; Bun 1.4.2 leaves that empty for a body that is a stream.
 */
const typeOf = (response: Response): string | undefined =>
  response.headers.get("content-type")?.split(";")[0];

try {
  step("The same file, plain and encrypted");
  const plain = await fetch(`${proxy.url}/plain/report`);
  checkEqual("plain: the page has it", await plain.text(), text);
  check("the proxy read it", proxy.saw("marker-of-a-report"));
  check("and its name", proxy.saw("marker-of-a-name.txt"));
  proxy.clear();

  const sealed = await secureFetch(`${proxy.url}/api/report`);
  const file = await sealed.blob();
  checkEqual("encrypted: the page has the same", await file.text(), text);
  checkEqual("with its type", typeOf(sealed), "text/plain");
  check("the proxy did not read it", !proxy.saw("marker-of-a-report"));
  check(
    "and its name",
    sealed.headers
      .get("content-disposition")
      ?.includes("marker-of-a-name.txt") === true,
  );
  check("nor the name", !proxy.saw("marker-of-a-name.txt"));

  step("A Blob");
  const blob = await secureFetch(`${proxy.url}/api/blob`);
  checkEqual("its type", typeOf(blob), "text/csv");
  checkEqual("its size", (await blob.blob()).size, text.length);

  step("A part of it");
  const part = await secureFetch(`${proxy.url}/api/report`, {
    headers: { range: "bytes=0-9" },
  });
  checkEqual("is answered with the whole file", part.status, 200);
  checkEqual("to the last byte", (await part.text()).length, text.length);
} finally {
  await close();
  await rm(folder, { recursive: true, force: true });
}

summary();
