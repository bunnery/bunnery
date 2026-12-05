import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

app.enableCors({
  origin: ["https://shop.example.com"],
});

app.get("/prices", (req, res) => {
  res.json({ bread: 2.5 });
});

async function askFrom(origin: string) {
  const answer = await app.fetch("/prices", {
    headers: { Origin: origin },
  });
  const allowed = answer.headers.get("Access-Control-Allow-Origin");
  console.log(`From ${origin}: allowed ${allowed}`);
}

const preflight = await app.fetch("/prices", {
  method: "OPTIONS",
  headers: {
    Origin: "https://shop.example.com",
    "Access-Control-Request-Method": "GET",
  },
});
console.log("Preflight:", preflight.status);

await askFrom("https://shop.example.com");
await askFrom("https://other.example.net");
