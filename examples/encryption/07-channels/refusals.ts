/**
 * What an encrypted channel refuses, and when: each mistake is an error at
 * start-up, before any socket opens, never plain text sent by accident.
 *
 * ```bash
 * bun 07-channels/refusals.ts
 * ```
 *
 * - **The declaration holds no key**, since a browser may import it: a
 *   `decryptor` or an `encryptor` in it is a `TypeError`, and so is a
 *   `fallback`, whose messages would go out in plain text. `encrypted` must be
 *   `true` or `false`.
 * - **Each side takes its half**: `handler()` needs `{ decryptor }` and the
 *   client's `channel()` the `encryptor`; a half given to a channel that is not
 *   encrypted is refused too. Both are `ConfigError`s.
 * - **`typedDataChannel()` refuses an encrypted contract**: a WebRTC data
 *   channel has its own encryption between the two peers.
 * - **An older reader stops**: reading `contract.meta.envelope` of an
 *   encrypted channel throws, so a version of bunnery that cannot encrypt
 *   fails rather than send plain text.
 */
import { channelContract, defineChannel } from "@bunnery/common";
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { typedDataChannel } from "@bunnery/client/webrtc";
import { createEncryptor } from "@bunnery/encryption";
import { z } from "zod";
import { decryptor, keys } from "../shared/app";
import { checkRejects, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("What an encrypted channel refuses");

/** A support channel's declaration, without `encrypted`. */
const spec = {
  path: "/support",
  receives: { say: z.object({ text: z.string() }) },
  sends: { said: z.object({ text: z.string() }) },
} as const;

/** A RegExp matching `text` exactly. */
function exactly(text: string): RegExp {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

const KEYLESS =
  "defineChannel(): the declaration holds no key, since a browser may import it: give handler() the decryptor, and the client's channel() the encryptor";

/* ------------------------------------------------------------------ */
step("The declaration: no key, no fallback, a boolean");

await checkRejects(
  "a decryptor in the declaration",
  // The types take it; the check is at run time, where a browser imports it.
  () => channelContract({ ...spec, encrypted: true, decryptor } as never),
  { name: "TypeError", message: exactly(KEYLESS) },
);
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
await checkRejects(
  "an encryptor in the declaration",
  () => channelContract({ ...spec, encrypted: true, encryptor } as never),
  { name: "TypeError", message: exactly(KEYLESS) },
);
await checkRejects(
  "a fallback",
  () =>
    channelContract({
      ...spec,
      encrypted: true,
      fallback: { say: () => undefined },
    } as never),
  {
    name: "TypeError",
    message: exactly(
      'defineChannel(): an encrypted channel has no "fallback": its messages would go out in plain text there',
    ),
  },
);
await checkRejects(
  'encrypted: "yes"',
  // @ts-expect-error -- encrypted is a boolean
  () => channelContract({ ...spec, encrypted: "yes" }),
  {
    name: "TypeError",
    message: exactly('defineChannel(): "encrypted" must be true or false'),
  },
);

/* ------------------------------------------------------------------ */
step("The server's half: handler() and its decryptor");

const sealed = defineChannel({ ...spec, encrypted: true });
const plain = defineChannel(spec);
await checkRejects(
  "an encrypted channel's handler() without a decryptor",
  () => sealed.handler({ say() {} }),
  {
    name: "ConfigError",
    message: exactly(
      'defineChannel("/support"): the channel is encrypted, so handler() needs { decryptor }, what createDecryptor() of @bunnery/encryption/server returns',
    ),
  },
);
await checkRejects(
  "a decryptor on a channel that is not encrypted",
  () => plain.handler({ say() {} }, { decryptor }),
  {
    name: "ConfigError",
    message: exactly(
      'defineChannel("/support"): handler() got a decryptor, and the channel is not encrypted: declare it with encrypted: true',
    ),
  },
);

/* ------------------------------------------------------------------ */
step("The client's half: channel() and its encryptor");

// Nothing connects: each refusal comes before a socket opens.
const api = createClient({ baseUrl: "http://127.0.0.1:9" });
await checkRejects(
  "an encrypted channel without the encryptor",
  // @ts-expect-error -- the types refuse it too: an encrypted contract needs the encryptor
  () => channel(api, sealed.contract, {}),
  {
    name: "ConfigError",
    message: exactly(
      'channel("/support"): the channel is encrypted, so it needs the encryptor option, what createEncryptor() of @bunnery/encryption returns',
    ),
  },
);
await checkRejects(
  "an encryptor on a channel that is not encrypted",
  () => channel(api, plain.contract, { encryptor } as never),
  {
    name: "ConfigError",
    message: exactly(
      'channel("/support"): got an encryptor, and the channel is not encrypted: declare it with encrypted: true',
    ),
  },
);

/* ------------------------------------------------------------------ */
step("typedDataChannel() and an older reader");

/** Enough of an `RTCDataChannel` for the refusal, which comes first. */
const dataChannel = {
  label: "support",
  readyState: "connecting",
  binaryType: "arraybuffer",
  addEventListener() {},
  removeEventListener() {},
  send() {},
  close() {},
} as unknown as Parameters<typeof typedDataChannel>[0];
await checkRejects(
  "typedDataChannel() over an encrypted contract",
  () => typedDataChannel(dataChannel, sealed.contract, { side: "client" }),
  {
    name: "TypeError",
    message: exactly(
      "typedDataChannel(): the contract says encrypted: true, which only channel() does; a data channel has its own encryption between the two peers",
    ),
  },
);
await checkRejects(
  "reading meta.envelope, as a version that cannot encrypt does",
  () => sealed.contract.meta.envelope,
  {
    name: "TypeError",
    message:
      /is encrypted, and the version of bunnery that reads it cannot encrypt/,
  },
);

summary();
