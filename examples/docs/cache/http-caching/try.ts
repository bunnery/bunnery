const url = "http://localhost:3000/prices";

async function read(label: string) {
  const response = await fetch(url);
  const state = response.headers.get("x-cache");
  const body = await response.text();
  console.log(`${label}: ${state} ${body}`);
}

await read("1");
await read("2");
await read("3");

await fetch(url, { method: "POST" }); // change the prices
await read("4");
