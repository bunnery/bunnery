/**
 * The mounts' `encryptor` option (`MountOptions`, `lib/kit/browser/mount.ts`)
 * is typed by the members a UI uses, with no import of @bunnery/encryption,
 * so the published declarations name no package an app may not have. This
 * file holds the two together: what `createEncryptor()` returns is taken as
 * it is (its `"~fetch"` for the UI's requests, its `"~channel"` for a live
 * socket), and an object without either member is refused, at compile time
 * (checked by `bun test --check` and `bun run check`) and in the members it
 * really has.
 */
import type { MountOptions } from "../../../lib/kit/browser/mount";
import { createEncryptor } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { describe, expect, it } from "bun:test";

/** The option's type. */
type MountEncryptor = NonNullable<MountOptions["encryptor"]>;

const { publicKey } = generateEncryptionKeys();

describe("the mounts' encryptor option", () => {
  it("takes what createEncryptor() returns, as it is", () => {
    const encryptor = createEncryptor({ publicKeys: publicKey });
    const options: MountOptions = { encryptor };
    const taken: MountEncryptor = encryptor;
    expect(options.encryptor).toBe(taken);
    // The members the UI calls are there, and functions.
    expect(typeof taken["~fetch"]).toBe("function");
    expect(typeof taken["~channel"]).toBe("function");
  });

  it("loads a fetch that sends through the one it is given", async () => {
    const encryptor: MountEncryptor = createEncryptor({
      publicKeys: publicKey,
    });
    const sent: string[] = [];
    const send = await encryptor["~fetch"]({
      fetch: (request) => {
        sent.push(request.headers.get("content-type") ?? "");
        return Promise.resolve(new Response("no", { status: 415 }));
      },
    });
    const response = await send("http://api.test/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"card":"4242"}',
    });
    expect(response.status).toBe(415);
    expect(sent).toEqual(["application/vnd.bunnery.encrypted"]);
  });

  it("negative control: an object without the two members is refused", () => {
    const encryptor = createEncryptor({ publicKeys: publicKey });
    // @ts-expect-error a value encryptor alone cannot encrypt a request
    const noFetch: MountEncryptor = { "~channel": encryptor["~channel"] };
    // @ts-expect-error nor can one without what opens a live socket
    const noChannel: MountEncryptor = { "~fetch": encryptor["~fetch"] };
    // @ts-expect-error nor a fetch given in its place
    const aFetch: MountOptions = { encryptor: globalThis.fetch };
    expect([noFetch, noChannel, aFetch]).toHaveLength(3);
  });
});
