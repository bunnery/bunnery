import {
  accountEnumeration,
  enumerationLeaks,
  fetchTarget,
  probeAnswers,
} from "@bunnery/security/testing";
import { expect, test } from "bun:test";
import { app } from "./app";

const name = "a login does not tell who has an account";

test(name, async () => {
  const usernames = ["ada", "grace", "alan", "edsger"];
  const attack = accountEnumeration({ usernames });
  const target = fetchTarget(app);
  const answers = await probeAnswers(attack, target);

  const known = new Set(["ada"]);
  // Every answer must take at least 290 ms.
  const leaks = enumerationLeaks(answers, known, 290);
  expect(leaks).toEqual([]);
});
