import { app } from "./server";

const json = { "Content-Type": "application/json" };
async function order(fields: object) {
  const body = JSON.stringify(fields);
  const init = { method: "POST", headers: json, body };
  const answer = await app.fetch("/orders", init);
  console.log(answer.status, await answer.text());
}
async function list(query: string) {
  const answer = await app.fetch(`/orders${query}`);
  console.log(answer.status, await answer.text());
}

const address = { street: "1 Mill Lane", postcode: "01234" };
await order({ loaves: ["rye"], address, coupon: "FREE" });
await order({ loaves: [], address: { street: "", postcode: "12" } });
await list("?page=2");
await list("?page=0");
