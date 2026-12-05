const base = "http://localhost:3000";

const first = await fetch(`${base}/hello`);
const tag = first.headers.get("ETag") ?? "";
console.log(first.status, await first.text());

const again = await fetch(`${base}/hello`, {
  headers: { "If-None-Match": tag },
});
console.log(again.status, "nothing new to send");

const big = await fetch(`${base}/notes`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ text: "x".repeat(20_000) }),
});
console.log(big.status, await big.text());
