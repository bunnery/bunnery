const base = "http://localhost:3000";

// A tiny file whose bytes really are a GIF picture.
const gif = (name: string) =>
  new File(["GIF89a\x01\x00\x01\x00\x00\x00\x00;"], name, {
    type: "image/gif",
  });

async function send(path: string, form: FormData) {
  const answer = await fetch(base + path, {
    method: "POST",
    body: form,
  });
  console.log(path, answer.status, await answer.text());
}

// Two photos on one field, and a text field.
const two = new FormData();
two.append("photos", gif("bread.gif"));
two.append("photos", gif("buns.gif"));
two.set("album", "Saturday");
await send("/gallery", two);

// Four: one more than the route takes.
const four = new FormData();
for (const n of [1, 2, 3, 4]) {
  four.append("photos", gif(`${n}.gif`));
}
await send("/gallery", four);

// A cover and two photos, on their own fields.
const shop = new FormData();
shop.set("cover", gif("front.gif"));
shop.append("photos", gif("oven.gif"));
shop.append("photos", gif("shelf.gif"));
shop.set("title", "Corner bakery");
await send("/listing", shop);

// A file on a field the route does not name.
const odd = new FormData();
odd.set("menu", gif("menu.gif"));
await send("/listing", odd);
