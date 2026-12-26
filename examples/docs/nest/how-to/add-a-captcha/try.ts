import { solvePowChallenge } from "@bunnery/security/challenge";
import type { PowChallengeData } from "@bunnery/security/challenge";

// What a refusal holds: the widgets that would do.
interface Widget {
  provider: string;
  field: string;
  data: PowChallengeData;
}
interface Refusal {
  code: string;
  captcha: { providers: Widget[] };
}

const url = "http://localhost:3000/signup";
const email = "ada@example.com";

// 1. Send the form without a token.
const first = await fetch(url, {
  method: "POST",
  body: new URLSearchParams({ email }),
});
const refusal = (await first.json()) as Refusal;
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
