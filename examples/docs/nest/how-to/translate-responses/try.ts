const base = "http://localhost:3000/basket";

/** Asks as a reader with these headers, and prints the answer. */
async function ask(who: string, path: string, headers: Record<string, string>) {
  const answer = await fetch(`${base}${path}`, { headers });
  const language = answer.headers.get("content-language");
  console.log(`${who} (${language}):`, await answer.text());
}

const french = { "accept-language": "fr-FR,fr;q=0.9,en;q=0.5" };
await ask("a French browser", "", french);
await ask("chose English", "", { ...french, cookie: "lang=en" });
await ask("a German browser", "", { "accept-language": "de" });
await ask("a French browser", "/b-7", french);
