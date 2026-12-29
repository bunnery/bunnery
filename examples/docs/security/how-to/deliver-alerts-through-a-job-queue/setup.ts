const api = "http://127.0.0.1:4000/security-api";
const headers = {
  "Content-Type": "application/json",
  "X-Bun-Security-Csrf": "1",
};

// A webhook channel, at a receiver that is not running yet.
const channel = {
  id: "ops",
  name: "Ops webhook",
  type: "webhook",
  url: "http://127.0.0.1:3000/hook",
};
const created = await fetch(`${api}/alerts/channels`, {
  method: "POST",
  headers,
  body: JSON.stringify(channel),
});
console.log(`Channel: ${created.status}`);

// A test alert: queued as a job at once.
const test = `${api}/alerts/channels/ops/test`;
const sent = await fetch(test, { method: "POST", headers });
console.log(`Test alert: ${sent.status}`);
