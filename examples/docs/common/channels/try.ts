const base = "127.0.0.1:3000/rooms/bakery";

// Without a name, the connection is refused before it opens.
const answer = await fetch(`http://${base}`, {
  headers: { Upgrade: "websocket", Connection: "Upgrade" },
});
console.log("no name:", answer.status);

const ws = new WebSocket(`ws://${base}?name=ada`);
let left = 3;

ws.onmessage = (event) => {
  console.log("got:", event.data);
  if (--left === 0) ws.close();
};

ws.onopen = () => {
  const say = (id: string, text: string) =>
    ws.send(JSON.stringify({ type: "say", id, data: { text } }));
  ws.send(JSON.stringify({ type: "join" }));
  say("m1", "hi");
  say("m2", "");
  ws.send(JSON.stringify({ type: "shout", data: {} }));
};
