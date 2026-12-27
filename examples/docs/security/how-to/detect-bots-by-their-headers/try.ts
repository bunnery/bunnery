import { z } from "zod";

const Problem = z.object({ code: z.string() });
const codeOf = (text: string) => Problem.parse(JSON.parse(text)).code;

const chrome =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" +
  " (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const firefox = "Mozilla/5.0 (X11; rv:133.0) Gecko/20100101 Firefox/133.0";
const headless = chrome.replace("Chrome", "HeadlessChrome");

const visits: [string, string, Record<string, string>][] = [
  [
    "a browser",
    "/app/home",
    { "User-Agent": chrome, "Sec-Fetch-Mode": "navigate" },
  ],
  ["curl", "/", { "User-Agent": "curl/8.5.0" }],
  ["no User-Agent", "/", { "User-Agent": "" }],
  ["a fake Chrome", "/app/home", { "User-Agent": chrome }],
  [
    "a fake Firefox",
    "/app/home",
    { "User-Agent": firefox, "Sec-CH-UA": '"Chromium"' },
  ],
  ["headless Chrome", "/", { "User-Agent": headless }],
];

for (const [who, path, headers] of visits) {
  const response = await fetch(`http://localhost:3000${path}`, {
    headers,
  });
  const text = await response.text();
  const { ok } = response;
  const answer = ok ? text.trim() : codeOf(text);
  console.log(`${who} ${path}: ${response.status} ${answer}`);
}
