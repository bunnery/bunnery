async function upload(name: string, bytes: number) {
  const form = new FormData();
  const picture = new Blob([new Uint8Array(bytes)]);
  form.append("avatar", picture, name);
  const answer = await fetch("http://localhost:3000/avatar", {
    method: "POST",
    body: form,
  });
  console.log(answer.status, await answer.text());
}

await upload("me.png", 2_000); // 2 KB
await upload("huge.png", 2_000_000); // 2 MB
