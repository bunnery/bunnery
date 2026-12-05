const secret = "replace-me-with-your-webhook-secret";
const body = JSON.stringify({ paid: 25 });
const signed = new Bun.CryptoHasher("sha256", secret)
  .update(body)
  .digest("hex");

const deliveries = [
  ["198.51.100.20", signed],
  ["198.51.100.20", "forged"],
  ["203.0.113.5", signed],
];

for (const [address, signature] of deliveries) {
  const url = "http://localhost:3000/webhooks/payments";
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "X-Forwarded-For": address,
      "X-Signature": signature,
    },
    body,
  });
  const answer = `${response.status} ${response.statusText}`;
  const kind = signature === signed ? "signed" : "forged";
  console.log(`${address}, ${kind}: ${answer}`);
}
