const base = "http://localhost:3000";

const signup = await fetch(`${base}/signups`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ to: "ada@example.com" }),
});
console.log(signup.status, await signup.text());

const now = await fetch(`${base}/sent`);
console.log("Sent at once:", await now.text());

await Bun.sleep(1000); // give the worker a moment
const later = await fetch(`${base}/sent`);
console.log("Sent a second later:", await later.text());
