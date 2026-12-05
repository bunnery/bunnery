const googlebot =
  "Mozilla/5.0 (compatible; Googlebot/2.1;" +
  " +http://www.google.com/bot.html)";

const visits = [
  ["66.249.66.1", googlebot],
  ["66.249.66.1", googlebot],
  ["66.249.66.1", googlebot],
  ["203.0.113.5", googlebot],
  ["198.51.100.7", "Mozilla/5.0"],
  ["198.51.100.7", "Mozilla/5.0"],
  ["198.51.100.7", "Mozilla/5.0"],
];

for (const [address, agent] of visits) {
  const response = await fetch("http://localhost:3000/", {
    headers: { "X-Forwarded-For": address, "User-Agent": agent },
  });
  const answer = `${response.status} ${response.statusText}`;
  const who = agent === googlebot ? "Googlebot" : "a browser";
  console.log(`${address} as ${who}: ${answer}`);
}
