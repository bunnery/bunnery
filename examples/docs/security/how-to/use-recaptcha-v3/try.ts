import { z } from "zod";

// What a refusal names: the widgets that would do.
const Provider = z.object({ provider: z.string() });
const Refusal = z.object({
  code: z.string(),
  captcha: z.object({ providers: z.array(Provider) }),
});

async function logIn(token: string, provider?: string) {
  const headers = new Headers({ "x-captcha-response": token });
  if (provider) headers.set("x-captcha-provider", provider);
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
    headers,
  });
  const text = await response.text();
  if (response.ok) return `200 ${text.trim()}`;
  const refusal = Refusal.parse(JSON.parse(text));
  const { providers } = refusal.captcha;
  const asks = providers.map((p) => p.provider).join(", ");
  return `${response.status} ${refusal.code}, asks ${asks}`;
}

console.log(`person: ${await logIn("person")}`);
console.log(`bot: ${await logIn("bot")}`);
console.log(`doubtful: ${await logIn("doubtful")}`);
console.log(`ticked: ${await logIn("ticked", "checkbox")}`);
