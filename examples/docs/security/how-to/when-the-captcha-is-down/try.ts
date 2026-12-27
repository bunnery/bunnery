import { z } from "zod";

const site = "http://localhost:3000";
const Problem = z.object({ code: z.string() });
const Status = z.object({ turnstile: z.string() });

async function post(path: string, token: string) {
  const response = await fetch(site + path, {
    method: "POST",
    headers: { "x-captcha-response": token },
  });
  const type = response.headers.get("content-type") ?? "";
  const body = type.includes("json")
    ? Problem.parse(await response.json()).code
    : (await response.text()).trim();
  const { status } = response;
  console.log(`${path} ${token}: ${status} ${body}`);
}

async function showStatus() {
  const response = await fetch(`${site}/status`);
  const { turnstile } = Status.parse(await response.json());
  console.log(`Turnstile is ${turnstile}`);
}

await post("/signup", "ok");
await post("/signup", "down");
await post("/contact", "down");
await post("/contact", "down");
await showStatus();
await post("/signup", "ok");
