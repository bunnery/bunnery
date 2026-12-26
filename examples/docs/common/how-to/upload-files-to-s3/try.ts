const form = new FormData();
const photo = new File(["not really a photo"], "cat.jpg");
form.append("photo", photo);

const answer = await fetch("http://127.0.0.1:3000/photos", {
  method: "POST",
  body: form,
});
const { key, size } = (await answer.json()) as {
  key: string;
  size: number;
};
console.log(answer.status, key.startsWith("uploads/"), size);
