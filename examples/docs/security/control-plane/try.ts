const api = "http://127.0.0.1:3000/security/api";
const headers = {
  Authorization: "Bearer ada-token",
  "Content-Type": "application/json",
  "X-Bun-Security-Csrf": "1",
};

// What the answers this script reads hold.
interface Published {
  version: { number: number };
}
interface Bundle {
  effective: { lists: { ip: string }[] };
}

async function call(method: string, path: string, body: object) {
  const response = await fetch(api + path, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  console.log(`${method} ${path}: ${response.status}`);
  return response.json();
}

// 1. Name a service.
await call("POST", "/services", { id: "shop", name: "Shop" });

// 2. Write a draft policy for every service.
await call("PUT", "/policies/global/draft", {
  policy: {
    lists: [{ ip: "203.0.113.0/24", action: "block" }],
  },
  revision: null,
});

// 3. Publish it.
const { version } = (await call("POST", "/policies/global/publish", {
  expectedHead: null,
  message: "Block a scanner",
})) as Published;
console.log(`Published version ${version.number}`);

// 4. Read the signed policy the shop service will get.
const answer = await fetch(`${api}/services/shop/bundle`, {
  headers,
});
const bundle = (await answer.json()) as Bundle;
const blocked = bundle.effective.lists[0].ip;
console.log(`shop's signed policy blocks ${blocked}`);
