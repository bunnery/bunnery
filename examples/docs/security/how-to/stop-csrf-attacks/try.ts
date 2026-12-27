import { z } from "zod";

const Problem = z.object({ code: z.string() });
const codeOf = (text: string) => Problem.parse(JSON.parse(text)).code;

const site = "http://localhost:3000";
const cookie = { Cookie: "session=ada-session" };

const posts: [string, string, Record<string, string>][] = [
  [
    "your own page",
    "/transfer",
    { ...cookie, "Sec-Fetch-Site": "same-origin" },
  ],
  [
    "another site",
    "/transfer",
    {
      ...cookie,
      "Sec-Fetch-Site": "cross-site",
      Origin: "https://attacker.example",
    },
  ],
  [
    "an old browser",
    "/transfer",
    { ...cookie, Origin: "https://attacker.example" },
  ],
  ["a server program", "/transfer", {}],
  [
    "back from paying",
    "/payments/return",
    {
      ...cookie,
      "Sec-Fetch-Site": "cross-site",
      Origin: "https://pay.example",
    },
  ],
];

for (const [who, path, headers] of posts) {
  const response = await fetch(site + path, {
    method: "POST",
    headers,
  });
  const text = await response.text();
  const ok = response.status === 200;
  const answer = ok ? text.trim() : codeOf(text);
  console.log(`${who}: ${response.status} ${answer}`);
}
