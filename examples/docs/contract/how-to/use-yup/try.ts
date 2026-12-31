import { ContractError, createReceiver } from "@bunnery/contract";
import { signUp } from "./contract";

const receive = createReceiver(signUp, "inbound");

const messages = [
  { data: { name: "hedy", email: "hedy@example.com" } },
  { data: { name: "ada", email: "ada@example.com" } },
  { data: { name: "al", email: "not an email" } },
];

for (const message of messages) {
  // yup answers with a Promise: await every check.
  const signup = await receive(message);
  if (signup instanceof ContractError) {
    for (const { path, message: text } of signup.issues) {
      console.log("refused:", path, "-", text);
    }
  } else {
    console.log("welcome:", signup.data.name);
  }
}

// sync() has no Promise to wait for, so it refuses.
try {
  receive.sync(messages[0]);
} catch (error) {
  console.log(String(error));
}
