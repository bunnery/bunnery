// A picture one pixel wide, written as text (base64).
const pixel = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAA" +
    "DUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
);

const url = "http://localhost:3000/avatars";

async function send(name: string, bytes: Uint8Array) {
  const form = new FormData();
  form.append("avatar", new File([bytes], name));
  const response = await fetch(url, {
    method: "POST",
    body: form,
  });
  console.log(name, response.status, await response.text());
}

await send("me.png", pixel);

const text = new TextEncoder().encode("not a picture");
await send("notes.png", text);

const huge = new Uint8Array(500_000);
huge.set(pixel);
await send("huge.png", huge);
