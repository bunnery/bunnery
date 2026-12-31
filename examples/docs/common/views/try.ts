const answer = await fetch("http://127.0.0.1:3000/products");
console.log(answer.status, answer.headers.get("Content-Type"));
console.log(await answer.text());
