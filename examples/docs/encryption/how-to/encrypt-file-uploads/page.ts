import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

// The same limit as the server's.
const maxBytes = 1_048_576;

// What someone between the page and the server can copy.
let copy = "";
const secureFetch = encryptedFetch(encryptor, {
  maxBytes,
  fetch: async (request) => {
    copy = await request.clone().text();
    return fetch(request);
  },
});

const url = "http://localhost:3000/api/documents";

const upload = async (scan: File) => {
  // In a page, the file comes from fileInput.files[0].
  const form = new FormData();
  form.append("note", "Scan of my passport");
  form.append("scan", scan);
  try {
    const response = await secureFetch(url, {
      method: "POST",
      body: form,
    });
    console.log("Status:", response.status);
    console.log("Encrypted:", response.encrypted);
    console.log(await response.json());
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    console.log("Not sent:", error.name);
  }
};

const type = "image/png";
const scan = ["passport-bytes"];
await upload(new File(scan, "passport.png", { type }));
const named = copy.includes("passport");
console.log("Copy shows the name:", named);

// Over the 100 kB a file may have: refused, encrypted.
const big = new File([new Uint8Array(200_000)], "big.png");
await upload(big);

// Over maxBytes: the page refuses it, and sends nothing.
const bytes = new Uint8Array(2_000_000);
await upload(new File([bytes], "huge.png"));
