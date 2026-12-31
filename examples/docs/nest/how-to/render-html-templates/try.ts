const answer = await fetch("http://localhost:3000/?name=Ada");
console.log(answer.status, answer.headers.get("content-type"));
console.log((await answer.text()).trim());
