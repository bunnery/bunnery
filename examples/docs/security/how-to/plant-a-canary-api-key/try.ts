// Calls the API with `key`, from the address `ip`.
async function call(key: string, ip: string) {
  const url = "http://localhost:3000/orders";
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${key}`,
      "X-Forwarded-For": ip,
    },
  });
  await response.body?.cancel();
  return response.status;
}

const ada = "demo-key-for-ada-not-a-real-secret";
const canary = "canary-key-in-the-q3-backup";

console.log("Ada's key:", await call(ada, "198.51.100.4"));
const office = "203.0.113.77";
const home = "198.51.100.4";
console.log("The canary:", await call(canary, office));
console.log("Then Ada's key:", await call(ada, office));
console.log("Ada, at home:", await call(ada, home));
