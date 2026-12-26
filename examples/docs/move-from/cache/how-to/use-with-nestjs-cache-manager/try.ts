const url = "http://localhost:3000/prices";

for (const item of ["bread", "bread", "milk"]) {
  const answer = await fetch(`${url}/${item}`);
  console.log(await answer.text());
}
