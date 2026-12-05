import { solvePowChallenge } from "@kingsleyweb/bun-security/challenge";
import type { PowChallengeData } from "@kingsleyweb/bun-security/challenge";

// What the server's answers hold.
interface Problem {
  code: string;
  challenge: { path: string; data: PowChallengeData };
}
interface Pass {
  clearance: string;
  header: string;
}

const url = "http://localhost:3000";
const json = { "Content-Type": "application/json" };

// 1. Ask without proof.
const first = await fetch(`${url}/signup`, { method: "POST" });
const problem = (await first.json()) as Problem;
console.log(`First try: ${first.status} ${problem.code}`);

// 2. Solve the puzzle, and send the answer.
const { data } = problem.challenge;
const answered = await fetch(url + problem.challenge.path, {
  method: "POST",
  headers: json,
  body: JSON.stringify({ answer: solvePowChallenge(data) }),
});
const { clearance, header } = (await answered.json()) as Pass;
console.log(`Answer: ${answered.status}, a pass in ${header}`);

// 3. Ask again, with the pass.
const second = await fetch(`${url}/signup`, {
  method: "POST",
  headers: { [header]: clearance },
});
console.log(`Second try: ${second.status} ${await second.text()}`);
