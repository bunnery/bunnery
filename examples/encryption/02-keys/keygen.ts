/**
 * Making a key pair: the `bunnery-encryption keygen` command, and
 * `generateEncryptionKeys()`, which does the same in code.
 *
 * ```bash
 * bunx @bunnery/encryption keygen             # in your project
 * bunx @bunnery/encryption keygen --id 2027   # with an id of your own
 * bun 02-keys/keygen.ts
 * ```
 *
 * - It prints two environment lines and writes nothing to disk. The private
 *   key (`bxk1.…`) goes in the server's secret store and the public one
 *   (`bxp1.…`) in the page. The package reads no environment variable.
 * - A key's text has its kind, its id and a checksum: a key that was cut off
 *   by a copy, or one given to the wrong side, stops the app as it starts.
 * - This example never prints a private key, and neither should your logs.
 */
import { createEncryptor } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import process from "node:process";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Making a key pair");

/* ------------------------------------------------------------------ */
step("The command");

// What `bunx @bunnery/encryption keygen --id 2027` runs.
const command = Bun.spawnSync([
  process.execPath,
  Bun.resolveSync("@bunnery/encryption/lib/server/cli", import.meta.dir),
  "keygen",
  "--id",
  "2027",
]);
const output = command.stdout.toString();
const env = Object.fromEntries(
  output
    .split("\n")
    .filter((line) => line.includes("=") && !line.startsWith("#"))
    .map((line) => line.split(/=(.*)/s, 2)),
) as Record<"ENCRYPTION_PRIVATE_KEYS" | "ENCRYPTION_PUBLIC_KEY", string>;

checkEqual("it exits 0", command.exitCode, 0);
checkEqual("two lines for the environment", Object.keys(env), [
  "ENCRYPTION_PRIVATE_KEYS",
  "ENCRYPTION_PUBLIC_KEY",
]);
show("the public key", `${env.ENCRYPTION_PUBLIC_KEY.slice(0, 40)}…`);
check(
  "each key names its kind and its id",
  env.ENCRYPTION_PRIVATE_KEYS.startsWith("bxk1.2027.") &&
    env.ENCRYPTION_PUBLIC_KEY.startsWith("bxp1.2027."),
);

const encryptor = createEncryptor({ publicKeys: env.ENCRYPTION_PUBLIC_KEY });
const decryptor = createDecryptor({ keys: env.ENCRYPTION_PRIVATE_KEYS });
checkEqual(
  "they work together",
  await decryptor.decrypt(await encryptor.encrypt("hi", { purpose: "test" }), {
    purpose: "test",
  }),
  "hi",
);

/* ------------------------------------------------------------------ */
step("In code");

const keys = generateEncryptionKeys();
show(
  "without an id, the key is named after the day",
  keys.publicKey.slice(0, 24),
);
check(
  "and the day is in both",
  /^bxp1\.\d{8}/.test(keys.publicKey) && /^bxk1\.\d{8}/.test(keys.privateKey),
);

/* ------------------------------------------------------------------ */
step("Mistakes are found at start-up");

await checkRejects(
  "a private key in the page",
  () => createEncryptor({ publicKeys: keys.privateKey }),
  { name: "TypeError" },
);
await checkRejects(
  "a public key on the server",
  () => createDecryptor({ keys: keys.publicKey }),
  { name: "TypeError" },
);
const cut = await checkRejects(
  "a key that was cut off by a copy",
  () => createDecryptor({ keys: keys.privateKey.slice(0, -1) }),
  { name: "TypeError" },
);
check(
  "the error does not quote the key",
  cut !== undefined &&
    !Bun.inspect(cut).includes(keys.privateKey.slice(20, 40)),
);

summary();
