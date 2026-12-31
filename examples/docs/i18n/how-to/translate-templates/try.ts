for (const language of ["en", "fr", "ar"]) {
  const answer = await fetch("http://localhost:3000/basket", {
    headers: { "accept-language": language },
  });
  const page = await answer.text();
  // The page's lang and dir, and its paragraph, as a browser gets them.
  const lang = page.match(/lang="([^"]*)"/)?.[1];
  const dir = page.match(/dir="([^"]*)"/)?.[1];
  console.log(`lang=${lang} dir=${dir}: ${page.match(/<p>.*<\/p>/)?.[0]}`);
}
