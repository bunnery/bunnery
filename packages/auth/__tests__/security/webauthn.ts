/**
 * A software authenticator for the passkey tests: an ES256 key with "none"
 * attestation, enough for `@better-auth/passkey`'s `@simplewebauthn/server`
 * to verify a registration and an assertion (spike evidence E18).
 */
import { Buffer } from "node:buffer";

const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = async (b: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", b));

// CBOR, only the shapes needed: unsigned/negative ints, byte and text strings, maps.
function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n];
  if (n < 256) return [(major << 5) | 24, n];
  return [(major << 5) | 25, n >> 8, n & 255];
}
function cbor(v: unknown): number[] {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const b = new TextEncoder().encode(v);
    return [...head(3, b.length), ...b];
  }
  if (v instanceof Uint8Array) return [...head(2, v.length), ...v];
  if (v instanceof Map) {
    const out = head(5, v.size);
    for (const [k, x] of v) out.push(...cbor(k), ...cbor(x));
    return out;
  }
  throw new Error("cbor: unsupported");
}

function der(sig: Uint8Array): Uint8Array {
  const int = (x: Uint8Array) => {
    let i = 0;
    while (i < x.length - 1 && x[i] === 0) i++;
    let y = x.slice(i);
    if ((y[0] ?? 0) & 0x80) y = new Uint8Array([0, ...y]);
    return [0x02, y.length, ...y];
  };
  const body = [...int(sig.slice(0, 32)), ...int(sig.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

export async function createAuthenticator(rpId: string, origin: string) {
  const keys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const credId = crypto.getRandomValues(new Uint8Array(16));
  const rpHash = await sha256(new TextEncoder().encode(rpId));
  let count = 0;
  const counter = () => {
    count++;
    return [
      count >>> 24,
      (count >>> 16) & 255,
      (count >>> 8) & 255,
      count & 255,
    ];
  };
  return {
    id: b64url(credId),
    async register(challenge: string) {
      const clientDataJSON = new TextEncoder().encode(
        JSON.stringify({ type: "webauthn.create", challenge, origin }),
      );
      const cose = new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, new Uint8Array(Buffer.from(jwk.x!, "base64url"))],
        [-3, new Uint8Array(Buffer.from(jwk.y!, "base64url"))],
      ]);
      const authData = new Uint8Array([
        ...rpHash,
        0x45, // UP | UV | AT
        ...counter(),
        ...new Uint8Array(16),
        0,
        credId.length,
        ...credId,
        ...cbor(cose),
      ]);
      const attestationObject = new Uint8Array(
        cbor(
          new Map<string, unknown>([
            ["fmt", "none"],
            ["attStmt", new Map()],
            ["authData", authData],
          ]),
        ),
      );
      return {
        id: b64url(credId),
        rawId: b64url(credId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64url(clientDataJSON),
          attestationObject: b64url(attestationObject),
          transports: ["internal"],
        },
      };
    },
    async assert(challenge: string) {
      const clientDataJSON = new TextEncoder().encode(
        JSON.stringify({ type: "webauthn.get", challenge, origin }),
      );
      const authData = new Uint8Array([...rpHash, 0x05, ...counter()]);
      const signed = new Uint8Array([
        ...authData,
        ...(await sha256(clientDataJSON)),
      ]);
      const sig = new Uint8Array(
        await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          keys.privateKey,
          signed,
        ),
      );
      return {
        id: b64url(credId),
        rawId: b64url(credId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64url(clientDataJSON),
          authenticatorData: b64url(authData),
          signature: b64url(der(sig)),
        },
      };
    },
  };
}
