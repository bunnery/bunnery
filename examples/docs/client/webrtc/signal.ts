import { BunHttpAdapter } from "@bunnery/common";
import { signallingRelay } from "@bunnery/common/webrtc";
import { signalling } from "./contracts";

// The server only passes messages between peers in a room.
// No WebRTC runs here.
export const app = new BunHttpAdapter();
app.ws(...signallingRelay(signalling));
