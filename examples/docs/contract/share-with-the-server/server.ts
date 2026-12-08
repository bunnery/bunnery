import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import {
  ContractError,
  createReceiver,
  createSender,
} from "@kingsleyweb/bun-common/contract";
import { signUp } from "./contract";

const receive = createReceiver(signUp, "inbound");
const reply = createSender(signUp, "outbound");

const app = new BunHttpAdapter();

app.post("/signup", async (req, res) => {
  const request = await receive({ body: req.body });
  if (request instanceof ContractError) {
    res.status(400).json({ issues: request.issues });
    return;
  }
  const answer = await reply({
    body: { welcome: `Welcome, ${request.body.name}` },
  });
  if (answer instanceof ContractError) throw answer;
  res.status(201).json(answer.body);
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
