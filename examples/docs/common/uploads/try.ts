const url = "http://127.0.0.1:3000/photos";

// A picture one pixel wide, written out in base64 text.
const dot = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAf" +
    "FcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAA" +
    "AABJRU5ErkJggg==",
);

async function upload(file: File) {
  const form = new FormData();
  form.append("caption", "My first upload");
  form.append("photo", file);
  const init = { method: "POST", body: form };
  const response = await fetch(url, init);
  console.log(response.status, await response.text());
}

const png = { type: "image/png" };
await upload(new File([dot], "dot.png", png));
await upload(new File(["not a picture"], "fake.png", png));

const big = new Uint8Array(2 * 1024 * 1024);
await upload(new File([big], "big.png", png));
