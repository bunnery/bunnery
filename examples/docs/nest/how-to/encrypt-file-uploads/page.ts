import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { z } from "zod";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const secureFetch = encryptedFetch(createEncryptor({ publicKeys }));
const url = "http://localhost:3000/documents";

/** A form with one file, as a page makes it. */
function upload(contents: string | Uint8Array<ArrayBuffer>): RequestInit {
  const body = new FormData();
  body.append("note", "the March scan");
  body.append(
    "scan",
    new File([contents], "lease.txt", { type: "text/plain" }),
  );
  return { method: "POST", body };
}

const sent = await secureFetch(url, upload("Flat 4, 12 High Street"));
console.log(sent.status, await sent.text());

// Over the interceptor's fileSize: the request was opened, so the 413 is encrypted.
const file = await secureFetch(url, upload(new Uint8Array(20 * 1024)));
console.log("file over 16 KB:", file.status, "encrypted:", file.encrypted);

// Over maxBytes: never opened, a plain 413 with a code.
const form = await secureFetch(url, upload(new Uint8Array(100 * 1024)));
const { code } = z.object({ code: z.string() }).parse(await form.json());
console.log(
  "form over 64 KB:",
  form.status,
  "encrypted:",
  form.encrypted,
  code,
);

// A form nobody encrypted.
const plain = await fetch(url, upload("Flat 4, 12 High Street"));
console.log("plain form:", plain.status);
