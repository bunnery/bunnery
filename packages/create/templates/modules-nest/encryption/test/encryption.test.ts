import { describe, expect, it } from "bun:test";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { z } from "zod";
import { createApp } from "../src/app";
import { createEncryptedApi } from "../src/client/encrypted";

/** What `GET /encryption-keys` answers: the public keys to encrypt to. */
const PublicKeys = z.object({ publicKeys: z.array(z.string()) });

describe("encryption", () => {
  // test/setup.ts gives the run a key pair of its own.
  it("answers its public key", async () => {
    const app = await createApp();
    const response = await app.fetch("/encryption-keys");
    expect(response.status).toBe(200);
    const { publicKeys } = PublicKeys.parse(await response.json());
    expect(publicKeys[0]).toStartWith("bxp1.");
  });

  it("takes an encrypted request, and answers it encrypted", async () => {
    const app = await createApp();
    const api = createEncryptedApi("http://localhost", (request) =>
      app.fetch(request),
    );
    const echo = await api.post("/secure/echo", { body: { text: "4242" } });
    expect(echo.ok).toBe(true);
    if (echo.ok) expect(echo.data.text).toBe("4242");
  });

  it("refuses a plain request with 415", async () => {
    const app = await createApp();
    const response = await app.fetch("/secure/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "4242" }),
    });
    expect(response.status).toBe(415);
    expect(await response.json()).toMatchObject({
      code: "ENCRYPTION_REQUIRED",
    });
  });

  it("refuses a copy of a request it received with 409", async () => {
    const app = await createApp();
    const { publicKeys } = PublicKeys.parse(
      await (await app.fetch("/encryption-keys")).json(),
    );
    let copy: RequestInit | undefined;
    const send = encryptedFetch(createEncryptor({ publicKeys }), {
      // Keeps a copy of what was sent, as someone on the way could.
      fetch: async (request) => {
        copy = {
          method: request.method,
          headers: new Headers(request.headers),
          body: await request.clone().arrayBuffer(),
        };
        return app.fetch(request);
      },
    });
    const first = await send("http://localhost/secure/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "pay once" }),
    });
    expect(first.status).toBe(200);
    expect((await app.fetch("/secure/echo", copy)).status).toBe(409);
  });
});
