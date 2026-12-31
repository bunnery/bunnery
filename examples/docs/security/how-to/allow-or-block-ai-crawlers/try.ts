const gptbot = "Mozilla/5.0 (compatible; GPTBot/1.2)";
const ccbot = "CCBot/2.0 (https://commoncrawl.org/faq/)";

const visits = [
  ["198.51.100.7", gptbot, "GPTBot"],
  ["203.0.113.5", gptbot, "a fake GPTBot"],
  ["192.0.2.9", ccbot, "CCBot"],
  ["192.0.2.10", "Mozilla/5.0", "a browser"],
];

for (const [address, agent, who] of visits) {
  const response = await fetch("http://localhost:3000/", {
    headers: { "X-Forwarded-For": address, "User-Agent": agent },
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${who} from ${address}: ${answer}`);
}
