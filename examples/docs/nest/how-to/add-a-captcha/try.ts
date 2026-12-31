import { solvePowChallenge } from "@bunnery/security/challenge";
import { z } from "zod";

// What a refusal holds: the widgets that would do.
const Widget = z.object({
  provider: z.string(),
  field: z.string(),
  data: z.object({
    algorithm: z.literal("SHA-256"),
    challenge: z.string(),
    maxnumber: z.number(),
    salt: z.string(),
    signature: z.string(),
  }),
});
const Refusal = z.object({
  code: z.string(),
  captcha: z.object({ providers: z.array(Widget) }),
});

const url = "http://localhost:3000/signup";
const email = "ada@example.com";

// 1. Send the form without a token.
const first = await fetch(url, {
  method: "POST",
  body: new URLSearchParams({ email }),
});
const refusal = Refusal.parse(await first.json());
const [widget] = refusal.captcha.providers;
if (!widget) throw new Error("no widget offered");
console.log(`No token: ${first.status} ${refusal.code}`);

// 2. Solve it, as the widget does in the page, and send the form again.
const token = solvePowChallenge(widget.data);
if (!token) throw new Error("no solution found");
const second = await fetch(url, {
  method: "POST",
  body: new URLSearchParams({ email, [widget.field]: token }),
});
console.log(`With a token: ${second.status} ${await second.text()}`);
