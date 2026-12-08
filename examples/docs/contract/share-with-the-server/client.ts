import {
  ContractError,
  createReceiver,
  createSender,
} from "@kingsleyweb/bun-contract";
import { signUp } from "./contract";

// The browser checks with the server's own rules.
const check = createSender(signUp, "inbound");
const read = createReceiver(signUp, "outbound");

export async function signUpWith(email: string, name: string) {
  const request = await check({ body: { email, name } });
  if (request instanceof ContractError) {
    // Show the problems next to the form, and send nothing.
    return request.issues.map((issue) => issue.path).join(", ");
  }
  const response = await fetch("http://localhost:3000/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request.body),
  });
  const body: unknown = await response.json();
  const answer = await read({ body });
  if (answer instanceof ContractError) return "Unexpected answer";
  return answer.body.welcome;
}
