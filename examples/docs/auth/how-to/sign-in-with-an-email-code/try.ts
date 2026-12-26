const base = "http://localhost:3000";
const email = "ada@example.com";

function post(path: string, body: object) {
  return fetch(`${base}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const askForACode = () =>
  post("/email-otp/send-verification-otp", {
    email,
    type: "sign-in",
  });

// 1. Ask for a code, as the sign-in form would.
const asked = await askForACode();
console.log(`Ask for a code: ${asked.status}`);

// 2. Type the code from the e-mail.
const otp = await Bun.file("mail.txt").text();
const signedIn = await post("/sign-in/email-otp", { email, otp });
console.log(`Sign in with it: ${signedIn.status}`);

const cookie = signedIn.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");
const me = await fetch(`${base}/me`, { headers: { cookie } });
console.log(`/me: ${me.status} ${await me.text()}`);

// 3. A code works once.
const again = await post("/sign-in/email-otp", { email, otp });
console.log(`The same code again: ${again.status}`);

// 4. Ask for more codes for the same inbox.
for (let ask = 2; ask <= 4; ask++) {
  const more = await askForACode();
  console.log(`Code ${ask}: ${more.status}`);
}
