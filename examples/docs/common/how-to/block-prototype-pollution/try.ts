import { app, profile } from "./server";

const headers = { "Content-Type": "application/json" };
async function send(path: string, method: string, body: string) {
  const init = { method, headers, body };
  const answer = await app.fetch(path, init);
  console.log(answer.status, await answer.text());
}
const patch = (body: string) => send("/profile", "PATCH", body);
const invite = (body: string) => send("/invites", "POST", body);

// Written as text, because JSON.parse makes __proto__ a key
// of its own, as it does for a request's body.
await patch('{"name":"Grace","__proto__":{"admin":true}}');
await patch('{"constructor":{"prototype":{"admin":true}}}');
await patch('{"name":"Grace","admin":true}');
console.log("the profile has admin:", "admin" in profile);
console.log("every object has admin:", "admin" in {});

await invite('{"ada@example.com":"owner"}');
