import { createEncryptor } from "@bunnery/encryption";
import { z } from "zod";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const seal = (value: string, purpose: string) =>
  encryptor.encrypt(value, { purpose });

// The form, its two private fields sealed.
async function order(card: string, street: string) {
  return {
    name: "Ada",
    card: await seal(card, "card"),
    address: {
      street: await seal(street, "street"),
      city: "London",
    },
  };
}

const Issue = z.object({ path: z.string(), message: z.string() });
const Answer = z.object({
  saved: z.string().optional(),
  issues: z.array(Issue).optional(),
});

async function send<Form>(label: string, form: Form) {
  const url = "http://localhost:3000/orders";
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(form),
  });
  const answer = Answer.parse(await response.json());
  const { saved, issues = [] } = answer;
  console.log(label, response.status);
  if (saved) console.log(`  saved: ${saved}`);
  for (const { path, message } of issues) {
    console.log(`  ${path}: ${message}`);
  }
}

const card = "4242424242424242";
const good = await order(card, "1 High St");
await send("Valid:", good);
await send("Bad card:", await order("4242", "1 High St"));
await send("Plain card:", { ...good, card });
await send("No name:", { ...good, name: "" });
// The street's sealed value, sent as the card.
const { street } = good.address;
await send("Swapped:", { ...good, card: street });
