const url = "http://127.0.0.1:3000/users/ada?page=2";

const asJson = await fetch(url, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Accept-Language": "en",
    Cookie: "theme=dark",
  },
  body: JSON.stringify({ age: 36 }),
});
console.log(await asJson.json());

const asForm = await fetch(url, {
  method: "POST",
  body: new URLSearchParams({ age: "36" }),
});
const answer = (await asForm.json()) as { body: unknown };
console.log(answer.body);
