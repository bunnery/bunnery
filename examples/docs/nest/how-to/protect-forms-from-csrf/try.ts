const url = "http://localhost:3000/transfer";
const form = "application/x-www-form-urlencoded";
const json = "application/json";

/** Posts a body with the headers a browser adds. */
async function post(label: string, site: string, type: string, body: string) {
  const answer = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": type,
      Origin: "https://bank.example.com",
      "Sec-Fetch-Site": site,
    },
    body,
  });
  const text = answer.ok ? await answer.text() : answer.statusText;
  console.log(label, answer.status, text);
}

await post("your page:", "same-origin", form, "to=Ada&amount=10");
await post("another site:", "cross-site", form, "to=Eve&amount=900");
await post("your page, bad JSON:", "same-origin", json, "{not json");
await post("another site, bad JSON:", "cross-site", json, "{not json");
