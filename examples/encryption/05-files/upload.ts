/**
 * Uploading a file. The page sends a form as it does with `fetch`;
 * `encryptedFetch()` puts the form together first and encrypts it whole, so
 * the files' names, types and contents are hidden, and the other fields too.
 *
 * ```bash
 * bun 05-files/upload.ts
 * ```
 *
 * - On the server, @bunnery/common's upload handlers see an ordinary form,
 *   with any storage. Disk storage here, in a folder the example removes.
 * - **What is stored is not encrypted**: the server opened it. Encrypt your
 *   disk, or the file again, when that matters.
 * - The upload is in memory whole on both sides, so use something else for
 *   very large files. `limits.ts` shows what bounds it.
 */
import {
  BunRouter,
  handleMultipartSingleFile,
  transformUploadOptions,
} from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, decryptor, keys, serve } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Uploading a file");

const folder = await mkdtemp(join(tmpdir(), "encryption-upload-"));
const scans = transformUploadOptions({ storageType: "disk", dest: folder });

const routes = new BunRouter();
routes.post("/documents", async (req, res) => {
  const { file, body } = await handleMultipartSingleFile(req, "scan", scans);
  res.status(201).json({
    name: file?.originalFilename,
    type: file?.mimetype,
    size: file?.size,
    note: body.note,
  });
});
const app = createApp();
app.use("/plain", routes);
app.use("/api", encryptedRoute(decryptor), routes);
const { proxy, close } = await serve(app);

const secureFetch = encryptedFetch(
  createEncryptor({ publicKeys: keys.publicKey }),
);

/** What the visitor chose: in a page, `fileInput.files[0]`. */
const scan = new File(["marker-in-the-file"], "marker-name.txt", {
  type: "text/plain",
});
/** The form, with the file and one more field. */
function form(): FormData {
  const data = new FormData();
  data.append("note", "marker-note");
  data.append("scan", scan);
  return data;
}
const expected = {
  name: "marker-name.txt",
  type: "text/plain",
  size: 18,
  note: "marker-note",
};

try {
  step("The same form, plain and encrypted");
  const plain = await fetch(`${proxy.url}/plain/documents`, {
    method: "POST",
    body: form(),
  });
  checkEqual("plain: the server has the file", await plain.json(), expected);
  for (const marker of ["marker-in-the-file", "marker-name", "marker-note"])
    check(`the proxy read "${marker}"`, proxy.saw(marker));
  proxy.clear();

  const sealed = await secureFetch(`${proxy.url}/api/documents`, {
    method: "POST",
    body: form(),
  });
  checkEqual(
    "encrypted: the server has the same",
    await sealed.json(),
    expected,
  );
  for (const marker of ["marker-in-the-file", "marker-name", "marker-note"])
    check(`the proxy did not read "${marker}"`, !proxy.saw(marker));

  step("What is stored");
  const stored = await readdir(folder);
  show("in the folder", `${stored.length} files`);
  checkEqual("one file for each upload", stored.length, 2);
  const contents = await Promise.all(
    stored.map((name) => Bun.file(join(folder, name)).text()),
  );
  checkEqual("both as the visitor had them", contents, [
    "marker-in-the-file",
    "marker-in-the-file",
  ]);

  step("A file without a form");
  app.post("/api/raw", (req, res) => {
    const { body } = req as { body: unknown };
    res.json({
      type: req.get("content-type"),
      size: body instanceof Uint8Array ? body.length : undefined,
    });
  });
  const raw = await secureFetch(`${proxy.url}/api/raw`, {
    method: "POST",
    body: new Blob([new Uint8Array(1_000)], {
      type: "application/octet-stream",
    }),
  });
  checkEqual("a Blob arrives with its type", await raw.json(), {
    type: "application/octet-stream",
    size: 1_000,
  });
} finally {
  await close();
  await rm(folder, { recursive: true, force: true });
}

summary();
