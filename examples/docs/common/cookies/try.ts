const base = "http://127.0.0.1:3000";

const login = await fetch(`${base}/login`, { method: "POST" });
const cookies = login.headers.getSetCookie();
for (const line of cookies) {
  // Expires changes every run, so it is left out here.
  console.log(line.replace(/; Expires=[^;]+/, ""));
}

// Send them back, as a browser would.
const jar = cookies.map((line) => line.split(";")[0]).join("; ");
const me = await fetch(`${base}/me`, { headers: { Cookie: jar } });
console.log("me:", await me.text());

// Change the signed value from ada to eve.
const forged = jar.replace("user=s%3Aada", "user=s%3Aeve");
const them = await fetch(`${base}/me`, { headers: { Cookie: forged } });
console.log("forged:", await them.text());
