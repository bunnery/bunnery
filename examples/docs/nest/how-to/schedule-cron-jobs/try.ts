const url = "http://localhost:3000/reports/refreshes";

await Bun.sleep(4500); // three runs, one a second
const answer = await fetch(url);
console.log(await answer.text());
