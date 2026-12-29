import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { connectPeer, typedDataChannel } from "@bunnery/client/webrtc";
import { cleanup } from "node-datachannel";
import { RTCPeerConnection } from "node-datachannel/polyfill";
import { game, signalling } from "./contracts";
import { app } from "./signal";

// Port 0: any free port, since both peers run in this process.
const server = await app.listen(0);
const api = createClient({
  baseUrl: `http://127.0.0.1:${server.port}`,
});

// Each peer joins the room on its own socket.
const join = async (peer: string) => {
  const sig = channel(api, signalling, {
    params: { room: "table-7" },
    query: { as: peer },
  });
  const { peers } = await sig.request("join", { peer });
  console.log(`${peer} joins, already there: [${peers.join(", ")}]`);
  return sig;
};
const adaSig = await join("ada");
const bobSig = await join("bob");

// Bob answers an offer and takes the channel it brings.
type Channel = ReturnType<RTCPeerConnection["createDataChannel"]>;
const bobChannel = new Promise<Channel>((resolve) => {
  bobSig.on("offer", (offer) => {
    const peer = connectPeer(bobSig, {
      to: offer.from,
      offer,
      rtc: RTCPeerConnection,
    });
    peer.connection.ondatachannel = (event) => resolve(event.channel);
  });
});

// Ada offers: her first data channel starts the exchange.
const ada = connectPeer(adaSig, { to: "bob", rtc: RTCPeerConnection });
const adaChannel = ada.createDataChannel("game");
const bobEnd = await bobChannel;
await new Promise<void>((open) => {
  if (adaChannel.readyState === "open") open();
  else adaChannel.addEventListener("open", () => open());
});
console.log("connected, peer to peer");

// The contract over the data channel: Ada plays its client side.
const toBob = typedDataChannel(adaChannel, game, { side: "client" });
const toAda = typedDataChannel(bobEnd, game, { side: "server" });

toAda.on("move", (move) => {
  toAda.send("moved", { by: "bob", x: move.x, y: move.y });
});
toAda.on("ping", (ping) => ({ at: ping.at }));
const seen = new Promise<string>((done) => {
  toBob.on("moved", (m) => done(`${m.by} saw ${m.x},${m.y}`));
});

toBob.send("move", { x: 3, y: 4 });
console.log(await seen);
const pong = await toBob.request("ping", { at: 1 });
console.log("pong:", pong.at);

try {
  toBob.send("move", { x: 1.5, y: 0 });
} catch (error) {
  console.log("refused:", error instanceof Error && error.name);
}

ada.close();
adaSig.close();
bobSig.close();
await app.close();
cleanup(); // node-datachannel's threads keep the process alive
