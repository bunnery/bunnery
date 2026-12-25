/**
 * Passkeys without a library: the options a server sends as JSON (WebAuthn's
 * `PublicKeyCredentialRequestOptionsJSON` and `…CreationOptionsJSON`, binary
 * fields as base64url) turned into what `navigator.credentials` takes, and a
 * credential turned back into JSON. The browser's own
 * `PublicKeyCredential.parseRequestOptionsFromJSON`,
 * `parseCreationOptionsFromJSON` and `credential.toJSON()` are used where they
 * exist; elsewhere the same conversion is done here, field by field.
 */

/** A JSON object as a server sends it. */
type Json = Readonly<Record<string, unknown>>;

/** Whether this browser can use passkeys at all. */
export function passkeysSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential === "function" &&
    typeof navigator.credentials?.get === "function"
  );
}

/** base64url (no padding) to bytes. */
export function fromBase64Url(text: string): ArrayBuffer {
  const base64 = text.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** Bytes to base64url (no padding). */
export function toBase64Url(buffer: ArrayBuffer | ArrayBufferView): string {
  const bytes =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** A credential descriptor list with its ids as bytes. */
function descriptors(
  list: unknown,
): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.map((entry: Json) => ({
    ...(entry as object),
    id: fromBase64Url(String(entry.id)),
  })) as PublicKeyCredentialDescriptor[];
}

/** The browser's JSON parsers, where it has them. */
interface JsonParsers {
  parseRequestOptionsFromJSON?: (
    json: Json,
  ) => PublicKeyCredentialRequestOptions;
  parseCreationOptionsFromJSON?: (
    json: Json,
  ) => PublicKeyCredentialCreationOptions;
}

/** Sign-in options from their JSON (`challenge` and `allowCredentials[].id` as bytes). */
export function requestOptionsFromJSON(
  json: Json,
): PublicKeyCredentialRequestOptions {
  const parsers = window.PublicKeyCredential as unknown as JsonParsers;
  if (typeof parsers.parseRequestOptionsFromJSON === "function") {
    return parsers.parseRequestOptionsFromJSON(json);
  }
  return {
    ...(json as object),
    challenge: fromBase64Url(String(json.challenge)),
    allowCredentials: descriptors(json.allowCredentials),
  } as PublicKeyCredentialRequestOptions;
}

/** Registration options from their JSON (`challenge`, `user.id` and `excludeCredentials[].id` as bytes). */
export function creationOptionsFromJSON(
  json: Json,
): PublicKeyCredentialCreationOptions {
  const parsers = window.PublicKeyCredential as unknown as JsonParsers;
  if (typeof parsers.parseCreationOptionsFromJSON === "function") {
    return parsers.parseCreationOptionsFromJSON(json);
  }
  const user = json.user as Json;
  return {
    ...(json as object),
    challenge: fromBase64Url(String(json.challenge)),
    user: { ...(user as object), id: fromBase64Url(String(user.id)) },
    excludeCredentials: descriptors(json.excludeCredentials),
  } as PublicKeyCredentialCreationOptions;
}

/** The fields of an assertion's or an attestation's response, as bytes. */
const BINARY_FIELDS = [
  "clientDataJSON",
  "authenticatorData",
  "signature",
  "userHandle",
  "attestationObject",
] as const;

/** A credential as JSON, ready to send (binary fields as base64url). */
export function credentialToJSON(credential: PublicKeyCredential): Json {
  const own = credential as unknown as { toJSON?: () => Json };
  if (typeof own.toJSON === "function") return own.toJSON();
  const response = credential.response as unknown as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  for (const name of BINARY_FIELDS) {
    const value = response[name];
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
      fields[name] = toBase64Url(value);
    }
  }
  const transports = (
    credential.response as AuthenticatorAttestationResponse
  ).getTransports?.();
  if (transports !== undefined) fields.transports = transports;
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: fields,
  };
}
