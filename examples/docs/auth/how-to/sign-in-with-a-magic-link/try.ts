const base = "http://localhost:3000";

// 1. Ask for a link, as the sign-in form would.
const asked = await fetch(`${base}/api/auth/sign-in/magic-link`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    email: "ada@example.com",
    callbackURL: "/me",
  }),
});
console.log(`Ask for a link: ${asked.status} ${await asked.text()}`);

// 2. Open the link, as Ada would from her inbox.
const link = await Bun.file("mail.txt").text();
const opened = await fetch(link, { redirect: "manual" });
const to = opened.headers.get("location");
console.log(`Open it: ${opened.status}, on to ${to}`);

const cookie = opened.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");
const me = await fetch(`${base}/me`, { headers: { cookie } });
console.log(`/me: ${me.status} ${await me.text()}`);

// 3. A link works once.
const again = await fetch(link, { redirect: "manual" });
console.log(`Again: ${again.headers.get("location")}`);
