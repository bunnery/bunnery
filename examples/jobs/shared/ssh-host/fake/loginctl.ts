/** A fake `loginctl show-user --property=Linger`, answering the host's configured `linger`. */
import process from "node:process";
import { readConfig } from "./state";

const args = process.argv.slice(2);
if (args[0] !== "show-user" || args[1] !== "--property=Linger") {
  process.stderr.write("fake loginctl: only show-user --property=Linger\n");
  process.exit(1);
}
const entry = readConfig().hosts[process.env.FAKE_HOST ?? ""];
process.stdout.write(`Linger=${entry?.linger === false ? "no" : "yes"}\n`);
process.exit(0);
