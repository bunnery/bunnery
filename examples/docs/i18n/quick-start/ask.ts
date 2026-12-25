// Asks for the basket as three different browsers would.
for (const language of ["en-GB", "fr-CA", "de"]) {
  const answer = await fetch("http://localhost:3000/basket", {
    headers: { "accept-language": language },
  });
  const answeredIn = answer.headers.get("content-language");
  console.log(`${language} → ${answeredIn}: ${await answer.text()}`);
}
