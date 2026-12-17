/**
 * How large an upload may be. `maxBytes` bounds the whole body, before it is
 * encrypted, on both sides; the limits inside the form (`fileSize`, `files`)
 * hold as ever. The smallest one wins.
 *
 * ```bash
 * bun 05-files/limits.ts
 * ```
 *
 * | Over | What the page gets |
 * |---|---|
 * | `maxBytes` of `encryptedFetch()` | a `RangeError`, and nothing is sent |
 * | `maxBytes` of `encryptedRoute()` | a `413` in plain text, with the code `TOO_LARGE` |
 * | the form's own `limits` | the app's answer, encrypted |
 *
 * - Use the same `maxBytes` on both sides: then the page says so before a
 *   large file travels. It is 10 MiB unless you set it.
 * - `request: { deferBody: true }` refuses a body that says it is too large
 *   before it is read. Without it the body has been read when it is refused.
 * - The form is a little larger than its files: about 200 bytes for each.
 */
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import {
  handleMultipartSingleFile,
  transformUploadOptions,
} from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createApp, decryptor, keys, serve } from "../shared/app";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("How large an upload may be");

const KiB = 1024;
const maxBytes = 100 * KiB;
const scans = transformUploadOptions({
  storageType: "memory",
  limits: { fileSize: 20 * KiB },
});

const app = createApp({ request: { deferBody: true } });
app.use("/api", encryptedRoute(decryptor, { maxBytes }));
app.post("/api/documents", async (req, res) => {
  const { file } = await handleMultipartSingleFile(req, "scan", scans);
  res.json({ size: file?.size });
});
app.use(((error, _req, res, _next) => {
  res.status(422).json({ error: (error as Error).message });
}) satisfies RouterErrorMiddlewareHandler);
const { proxy, close } = await serve(app);
const url = `${proxy.url}/api/documents`;

const encryptor = createEncryptor({ publicKeys: keys.publicKey });
/** A form with one file of `size` bytes. */
function upload(size: number): RequestInit {
  const body = new FormData();
  body.append("scan", new File([new Uint8Array(size)], "scan.bin"));
  return { method: "POST", body };
}

try {
  const page = encryptedFetch(encryptor, { maxBytes });

  step("Within every limit");
  const small = await page(url, upload(10 * KiB));
  checkEqual("it is stored", await small.json(), { size: 10 * KiB });
  const size = proxy.bytes();
  show("bytes on the way, both directions", size);
  check("little more than the file", size < 12 * KiB + 500, size);

  step("Over the page's maxBytes");
  proxy.clear();
  await checkRejects("a RangeError", () => page(url, upload(200 * KiB)), {
    name: "RangeError",
  });
  checkEqual("and nothing was sent", proxy.bytes(), 0);

  step("Over the server's maxBytes");
  const careless = encryptedFetch(encryptor); // up to 10 MiB
  const large = await careless(url, upload(200 * KiB));
  checkEqual(
    "a 413 in plain text",
    [large.status, large.encrypted],
    [413, false],
  );
  checkEqual(
    "with its code",
    ((await large.json()) as { code: string }).code,
    "TOO_LARGE",
  );

  step("Over the form's own limit");
  const oneFile = await page(url, upload(30 * KiB));
  checkEqual(
    "the app's own answer, encrypted",
    [oneFile.status, oneFile.encrypted],
    [422, true],
  );
  show("what it says", await oneFile.text());
} finally {
  await close();
}

summary();
