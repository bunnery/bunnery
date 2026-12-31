import { security, server, token } from "./server";

// The address every call from your back end leaves from.
const egress = "192.0.2.10";

async function call(token?: string) {
  const forwarded = { "X-Forwarded-For": egress };
  const headers = new Headers(forwarded);
  if (token) headers.set("X-Service-Token", token);
  const response = await fetch(server.url, { headers });
  await response.body?.cancel();
  return response.status;
}

async function calls(count: number, token?: string) {
  const statuses = [];
  for (let i = 0; i < count; i++) {
    statuses.push(await call(token));
  }
  return statuses.join(" ");
}

console.log(`Without the token: ${await calls(4)}`);

// Something bans the shared address.
const ban = { ip: egress, duration: "1h", reason: "test" };
security.ban(ban);
console.log(`Banned, without it: ${await calls(1)}`);

const passed = await calls(5, token);
console.log(`With the token: ${passed}`);
console.log(`A wrong token: ${await calls(1, "guessed")}`);

await server.stop();
security.close();
