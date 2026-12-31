// The page answers in the reader's language, from Accept-Language.
for (const language of ["ar", "he-IL", "fr, en;q=0.5"]) {
  const page = await fetch("http://localhost:3000/admin/jobs/", {
    headers: { "accept-language": language },
  });
  const html = /<html[^>]*>/.exec(await page.text())?.[0];
  console.log(
    `${language.padEnd(12)} ${html} (Vary: ${page.headers.get("vary")})`,
  );
}

// When a reader picks another language, the page loads its messages.
const arabic = await fetch("http://localhost:3000/admin/jobs/i18n/ar.json");
console.log(`Arabic messages: ${arabic.status}`);
