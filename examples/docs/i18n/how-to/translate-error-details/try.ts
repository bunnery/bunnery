for (const language of ["en", "fr"]) {
  const answer = await fetch("http://127.0.0.1:3000/orders/A-17", {
    headers: { "accept-language": language },
  });
  console.log(
    answer.status,
    answer.headers.get("content-language"),
    await answer.text(),
  );
}
