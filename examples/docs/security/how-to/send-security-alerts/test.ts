const api = "http://127.0.0.1:4000/security-api";

const sent = await fetch(`${api}/alerts/channels/ops/test`, {
  method: "POST",
  headers: { "X-Bun-Security-Csrf": "1" },
});
console.log(`Test alert queued: ${sent.status}`);

// Wait for the control plane to deliver it.
let got = "nothing yet";
for (let i = 0; i < 50 && got === "nothing yet"; i++) {
  await Bun.sleep(100);
  got = await (await fetch("http://127.0.0.1:3000/")).text();
}
console.log(`The receiver got: ${got}`);
