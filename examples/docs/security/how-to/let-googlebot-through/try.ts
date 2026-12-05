const googlebot =
  "Mozilla/5.0 (compatible; Googlebot/2.1;" +
  " +http://www.google.com/bot.html)";

// Each follows six old links that lead nowhere.
const visitors = [
  ["66.249.66.1", googlebot, "Googlebot"],
  ["203.0.113.5", "Mozilla/5.0", "a scanner"],
];

for (const [address, agent, who] of visitors) {
  const answers: number[] = [];
  for (let page = 1; page <= 6; page++) {
    const url = `http://localhost:3000/old-page-${page}`;
    const response = await fetch(url, {
      headers: {
        "X-Forwarded-For": address,
        "User-Agent": agent,
      },
    });
    answers.push(response.status);
  }
  console.log(`${who}: ${answers.join(" ")}`);
}
