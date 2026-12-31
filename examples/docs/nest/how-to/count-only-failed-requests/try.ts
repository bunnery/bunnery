const base = "http://localhost:3000";

/** Signs in with a password, and returns the status. */
async function signIn(password: string) {
  const answer = await fetch(`${base}/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  return answer.status;
}

/** Asks for a month's report as someone, and returns the status. */
async function report(who: string, month: number) {
  const headers = { authorization: `Bearer token-${who}` };
  const url = `${base}/reports?month=${month}`;
  return (await fetch(url, { headers })).status;
}

const good = [];
for (let i = 0; i < 5; i++) good.push(await signIn("correct horse"));
console.log("five right passwords:", good.join(" "));

const bad = [];
for (let i = 0; i < 4; i++) bad.push(await signIn("guess"));
console.log("four wrong passwords:", bad.join(" "));
console.log("then the right one:", await signIn("correct horse"));

const grace = [await report("grace", 13), await report("grace", 5)];
grace.push(await report("grace", 6));
console.log("grace (free):", grace.join(" "));

const ada = [];
for (let i = 1; i <= 4; i++) ada.push(await report("ada", i));
console.log("ada (pro):", ada.join(" "));
