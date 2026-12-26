const url = "http://localhost:3000/whoami";

/** Calls the app as a proxy would, with X-Forwarded-For. */
async function via(label: string, forwardedFor: string) {
  const headers = { "X-Forwarded-For": forwardedFor };
  const answer = await fetch(url, { headers });
  console.log(label, await answer.text());
}

await via("From the proxy:", "203.0.113.7");
await via("A forged entry:", "198.51.100.9, 203.0.113.7");
