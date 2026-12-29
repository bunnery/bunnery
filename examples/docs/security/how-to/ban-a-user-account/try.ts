const app = "http://localhost:3000/orders";
const admin = "http://127.0.0.1:4000";

// One visit to the app, as a signed-in person.
async function visit(token: string, address: string) {
  const headers = {
    Authorization: `Bearer ${token}`,
    "X-Forwarded-For": address,
  };
  const response = await fetch(app, { headers });
  const text = await response.text();
  console.log(`${token} from ${address}: ${text.trim()}`);
}

async function call(method: string, path: string) {
  const response = await fetch(admin + path, { method });
  const text = await response.text();
  console.log(`${method} ${path}: ${text.trim()}`);
}

await visit("token-ada", "203.0.113.5");
// Support bans Ada's account, then she tries again,
// from home and from her phone.
await call("POST", "/ban/ada");
await visit("token-ada", "203.0.113.5");
await visit("token-ada", "198.51.100.7");
await visit("token-bob", "203.0.113.5");
await call("GET", "/bans");
await call("DELETE", "/ban/ada");
await visit("token-ada", "198.51.100.7");
