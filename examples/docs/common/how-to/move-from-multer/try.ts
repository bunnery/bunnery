import { rm } from "node:fs/promises";
import { app } from "./server";

// A one-pixel PNG.
const png = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==",
);
const type = "image/png";
const image = (name: string) => new File([png], name, { type });
// Claims to be a PNG, but is text.
const text = (name: string) => new File(["hello"], name, { type });

async function send(path: string, form: FormData) {
  const answer = await app.fetch(path, { method: "POST", body: form });
  console.log(path, answer.status, await answer.text());
}

function form(entries: [string, string | File][]) {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

await send("/profile", form([["avatar", image("me.png")]]));
await send("/profile", form([["avatar", text("me.txt")]]));
const pixels = new Uint8Array(70 * 1024);
const big = new File([png, pixels], "big.png", {
  type: "image/png",
});
await send("/profile", form([["avatar", big]]));

const photos = ["a.png", "b.png", "c.png"].map(image);
await send("/photos", form(photos.map((p) => ["photos", p])));
await send(
  "/photos",
  form([...photos, image("d.png")].map((p) => ["photos", p])),
);
await send("/photos", form([["other", image("x.png")]]));

await send(
  "/listing",
  form([
    ["cover", image("front.png")],
    ["gallery", image("1.png")],
    ["gallery", image("2.png")],
  ]),
);
await send(
  "/contact",
  form([
    ["name", "Ada"],
    ["address[city]", "London"],
  ]),
);
await send("/contact", form([["cv", text("cv.txt")]]));

await send(
  "/documents",
  form([
    ["docs", text("one.txt")],
    ["docs", text("two.txt")],
  ]),
);
await send(
  "/documents",
  form(["1", "2", "3"].map((n) => ["docs", text(`${n}.txt`)])),
);

await rm("uploads", { recursive: true, force: true });
