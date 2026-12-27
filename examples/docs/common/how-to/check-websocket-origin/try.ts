const url = "ws://localhost:3000/orders";
const cookie = "session=s-ada-1";

type Sent = Record<string, string>;

// Opens a socket with the headers a browser would send,
// and says what happened.
function connect(label: string, headers: Sent) {
  const done = Promise.withResolvers<void>();
  const ws = new WebSocket(url, { headers });
  ws.onmessage = (event) => {
    console.log(`${label}: ${String(event.data)}`);
    ws.close();
  };
  ws.onerror = () => console.log(`${label}: refused`);
  ws.onclose = () => done.resolve();
  return done.promise;
}

const own = "https://bakery.example.com";
const other = "https://evil.example.net";

await connect("own page", { origin: own, cookie });
await connect("other site", { origin: other, cookie });
await connect("a script", { cookie });
await connect("signed out", { origin: own });

// The same checks answer a plain request, with a reason.
const answer = await fetch("http://localhost:3000/orders", {
  headers: { origin: other, cookie },
});
console.log(answer.status, await answer.text());
