for (const id of ["1", "2", "3"]) {
  const url = `http://localhost:3000/users/${id}`;
  const answer = await fetch(url);
  console.log(answer.status, await answer.text());
}
