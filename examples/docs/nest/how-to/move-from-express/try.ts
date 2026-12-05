const base = "http://localhost:3000/profile";

const profile = await fetch(base, {
  headers: { Cookie: "name=Ada" },
});
console.log(profile.status, await profile.text());

const form = new FormData();
form.append("photo", new File(["..."], "me.jpg"));
const photo = await fetch(`${base}/photo`, {
  method: "POST",
  body: form,
});
console.log(photo.status, await photo.text());
