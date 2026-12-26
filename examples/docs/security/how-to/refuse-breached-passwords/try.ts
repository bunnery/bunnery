const url = "http://localhost:3000/signup";
const email = "ada@mail.org";

async function signUp(password: string) {
  const response = await fetch(url, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const text = await response.text();
  const { ok, status } = response;
  const reply = ok ? text : JSON.parse(text).message;
  const answer = String(reply).trim();
  console.log(`${password}: ${status} ${answer}`);
}

await signUp("Password123!");
await signUp("correct horse battery staple");
