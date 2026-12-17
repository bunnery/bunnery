/**
 * An upload to an encrypted controller. `FileInterceptor` sees an ordinary
 * form, and its limits hold; the file's name, its type, its contents and the
 * other fields are hidden on the way.
 *
 * ```bash
 * bun 16-encryption/upload.ts   # from examples/nest
 * ```
 *
 * - `@Encrypted()` is on the controller here, so it covers every route of it.
 *   `maxBytes` is this controller's own: each option is looked for on the
 *   method, then on the controller, then on the module.
 * - **Two limits, two answers.** Over `maxBytes`, which counts the whole form,
 *   the request is never opened: a plain `413` with a `code`. Over the
 *   interceptor's `fileSize` it was, so that `413` is encrypted.
 */
import type { StoredDocument } from "./modules/documents/documents.dto";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { keys, serveApp } from "./helpers/api";

title("An upload to an encrypted controller");

const { proxy, close } = await serveApp();
const url = `${proxy.url}/documents`;
const secureFetch = encryptedFetch(
  createEncryptor({ publicKeys: keys.publicKey }),
);

/** A form with one file, as a page makes it. */
function upload(contents: string | Uint8Array<ArrayBuffer>): RequestInit {
  const body = new FormData();
  body.append("note", "marker-note");
  body.append(
    "scan",
    new File([contents], "marker-name.txt", { type: "text/plain" }),
  );
  return { method: "POST", body };
}

try {
  step("The control: the form in plain text");
  const refused = await fetch(url, upload("marker-contents"));
  checkEqual("is refused", refused.status, 415);
  check("after the proxy read it", proxy.saw("marker-contents"));
  proxy.clear();

  step("Encrypted");
  const sent = await secureFetch(url, upload("marker-contents"));
  const document = (await sent.json()) as StoredDocument;
  checkEqual("the interceptor has the file", document, {
    name: "marker-name.txt",
    type: "text/plain",
    size: 15,
    note: "marker-note",
  });
  const list = await secureFetch(url);
  checkEqual(
    "the controller's other route is encrypted too",
    list.encrypted,
    true,
  );
  checkEqual("and has it", await list.json(), [document]);
  check("the proxy read nothing of it", !proxy.saw("marker"));

  step("Limits");
  const file = await secureFetch(url, upload(new Uint8Array(20 * 1024)));
  checkEqual(
    "over the interceptor's fileSize: encrypted",
    [file.status, file.encrypted],
    [413, true],
  );
  const form = await secureFetch(url, upload(new Uint8Array(100 * 1024)));
  checkEqual(
    "over maxBytes: plain, with a code",
    [
      form.status,
      form.encrypted,
      ((await form.json()) as { code: string }).code,
    ],
    [413, false, "TOO_LARGE"],
  );
} finally {
  await close();
}

summary();
