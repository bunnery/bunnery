import { expect, test } from "bun:test";
import {
  credentialStuffing,
  handlerTarget,
  runAttack,
} from "@kingsleyweb/bun-security/testing";
import { handler } from "./app";

test("a list of stolen passwords is stopped", async () => {
  // 1,000 stolen usernames and passwords, from one address.
  const attack = credentialStuffing({
    count: 1000,
    client: "198.51.100.66",
  });
  const target = handlerTarget(handler);
  const result = await runAttack(attack, target);

  console.log(`Sent: ${result.sent}`);
  const answers = JSON.stringify(result.byStatus);
  const first = result.firstRefused! + 1;
  console.log(`Answers: ${answers}`);
  console.log(`First refused: attempt ${first}`);

  expect(result.firstRefused).toBe(3);
  expect(result.byStatus["403"]).toBe(997);
});
