import { z } from "zod";

const Problem = z.object({ code: z.string() });

// The same server, asked for under four names.
const names = [
  "shop.example.com",
  "localhost:3000",
  "evil.example",
  "127.0.0.1:3000",
];
for (const host of names) {
  const response = await fetch("http://localhost:3000/", {
    headers: { Host: host },
  });
  const text = await response.text();
  const said = response.ok ? text : Problem.parse(JSON.parse(text)).code;
  console.log(`${host}: ${response.status} ${said}`);
}
