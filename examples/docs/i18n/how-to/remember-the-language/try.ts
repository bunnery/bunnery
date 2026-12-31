// A browser set to German, which picks French on the site, then goes back.
const site = "http://localhost:3000";
const browser = { "accept-language": "de-DE,de;q=0.9" };

async function basket(cookie?: string): Promise<void> {
  const answer = await fetch(`${site}/basket`, {
    headers: cookie === undefined ? browser : { ...browser, cookie },
  });
  const lang = answer.headers.get("content-language");
  console.log(
    `${await answer.text()} (${lang}; vary: ${answer.headers.get("vary")})`,
  );
}

await basket();

const picked = await fetch(`${site}/language?lang=fr`, { method: "POST" });
const cookie = picked.headers.get("set-cookie")?.split(";")[0] ?? "";
console.log(`picked French: ${picked.status}, ${cookie}`);
await basket(cookie);

// A cookie naming a language the site does not offer is ignored.
await basket("lang=xx");

const refused = await fetch(`${site}/language?lang=xx`, { method: "POST" });
console.log(`${refused.status} ${await refused.text()}`);
