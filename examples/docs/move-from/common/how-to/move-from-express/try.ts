const base = "http://127.0.0.1:3000/api/users";

const made = await fetch(base, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "Grace" }),
});
console.log("POST", made.status, made.headers.get("Location"));
console.log("  ", await made.text());

const ada = await fetch(`${base}/7`, {
  headers: { Origin: "https://shop.example.com" },
});
const allow = ada.headers.get("Access-Control-Allow-Origin");
console.log("GET /7", ada.status, await ada.text());
console.log("   CORS:", allow);

const none = await fetch(`${base}/99`);
console.log("GET /99", none.status, await none.text());
