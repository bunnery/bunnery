const url = "http://localhost:3000/orders";
const response = await fetch(url);

console.log(response.status);
console.log(response.headers.get("content-type"));
console.log(await response.text());
