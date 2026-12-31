/**
 * Passkeys without a library: the options a server sends as JSON (WebAuthn's
 * `PublicKeyCredentialRequestOptionsJSON` and `…CreationOptionsJSON`, binary
 * fields as base64url) turned into what `navigator.credentials` takes, and a
 * credential turned back into JSON. The browser's own
 * `PublicKeyCredential.parseRequestOptionsFromJSON`,
 * `parseCreationOptionsFromJSON` and `credential.toJSON()` are used where they
 * exist; elsewhere the same conversion is done here, field by field.
 */

import type { JsonObject, JsonValue } from "@bunnery/contract";
import { parseJson } from "@bunnery/contract";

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

/** Whether `value` is a JSON object (not an array, not `null`). */
function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `value` when it is a string, else `undefined`. */
function stringOf(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** `value` when it is a number, else `undefined`. */
function numberOf(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/** `value` when it is a boolean, else `undefined`. */
function booleanOf(value: JsonValue | undefined): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

/** `value`'s strings when it is a list, else `undefined`. */
function stringsOf(value: JsonValue | undefined): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((item) => typeof item === "string")
    : undefined;
}

/** `value` when it is one of `allowed`, else `undefined`. */
function oneOf<T extends string>(
  allowed: readonly T[],
  value: string | undefined,
): T | undefined {
  return allowed.find((known) => known === value);
}

/** A field the options cannot do without, or a `TypeError` naming it. */
function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new TypeError(`the passkey options lack ${name}`);
  }
  return value;
}

/**
 * The extensions that carry no bytes (`appid`, `credProps`); any other is
 * left out, so a browser is never given one in the wrong form.
 */
function readExtensions(
  value: JsonValue | undefined,
): AuthenticationExtensionsClientInputsJSON | undefined {
  return isObject(value)
    ? { appid: stringOf(value.appid), credProps: booleanOf(value.credProps) }
    : undefined;
}

/** A credential descriptor list in its JSON form; an entry without an `id` is left out. */
function readDescriptors(
  value: JsonValue | undefined,
): PublicKeyCredentialDescriptorJSON[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: PublicKeyCredentialDescriptorJSON[] = [];
  for (const entry of value) {
    const id = isObject(entry) ? stringOf(entry.id) : undefined;
    if (isObject(entry) && id !== undefined) {
      out.push({
        id,
        type: stringOf(entry.type) ?? "public-key",
        transports: stringsOf(entry.transports),
      });
    }
  }
  return out;
}

/** Sign-in options as the server sent them, in the browser's JSON form. */
function readRequestOptions(
  json: JsonObject,
): PublicKeyCredentialRequestOptionsJSON {
  return {
    challenge: required(stringOf(json.challenge), "a challenge"),
    allowCredentials: readDescriptors(json.allowCredentials),
    extensions: readExtensions(json.extensions),
    hints: stringsOf(json.hints),
    rpId: stringOf(json.rpId),
    timeout: numberOf(json.timeout),
    userVerification: stringOf(json.userVerification),
  };
}

/** The transports a descriptor may name. */
const TRANSPORTS: readonly AuthenticatorTransport[] = [
  "ble",
  "hybrid",
  "internal",
  "nfc",
  "usb",
];

/** The authenticator attachments. */
const ATTACHMENTS: readonly AuthenticatorAttachment[] = [
  "cross-platform",
  "platform",
];

/** The resident-key and user-verification requirements (the same three words). */
const REQUIREMENTS: readonly (ResidentKeyRequirement &
  UserVerificationRequirement)[] = ["discouraged", "preferred", "required"];

/** The attestation preferences. */
const ATTESTATIONS: readonly AttestationConveyancePreference[] = [
  "direct",
  "enterprise",
  "indirect",
  "none",
];

/** The authenticator choices of registration options. */
function readSelection(
  value: JsonValue | undefined,
): AuthenticatorSelectionCriteria | undefined {
  return isObject(value)
    ? {
        authenticatorAttachment: oneOf(
          ATTACHMENTS,
          stringOf(value.authenticatorAttachment),
        ),
        requireResidentKey: booleanOf(value.requireResidentKey),
        residentKey: oneOf(REQUIREMENTS, stringOf(value.residentKey)),
        userVerification: oneOf(REQUIREMENTS, stringOf(value.userVerification)),
      }
    : undefined;
}

/** Registration options as the server sent them, in the browser's JSON form. */
function readCreationOptions(
  json: JsonObject,
): PublicKeyCredentialCreationOptionsJSON {
  const { rp, user } = json;
  if (!isObject(rp) || !isObject(user)) {
    throw new TypeError("the passkey options lack rp or user");
  }
  const pubKeyCredParams: PublicKeyCredentialParameters[] = [];
  if (Array.isArray(json.pubKeyCredParams)) {
    for (const entry of json.pubKeyCredParams) {
      if (isObject(entry) && typeof entry.alg === "number") {
        pubKeyCredParams.push({ alg: entry.alg, type: "public-key" });
      }
    }
  }
  return {
    challenge: required(stringOf(json.challenge), "a challenge"),
    rp: { name: required(stringOf(rp.name), "rp.name"), id: stringOf(rp.id) },
    user: {
      id: required(stringOf(user.id), "user.id"),
      name: required(stringOf(user.name), "user.name"),
      displayName: required(stringOf(user.displayName), "user.displayName"),
    },
    pubKeyCredParams,
    attestation: stringOf(json.attestation),
    authenticatorSelection: readSelection(json.authenticatorSelection),
    excludeCredentials: readDescriptors(json.excludeCredentials),
    extensions: readExtensions(json.extensions),
    hints: stringsOf(json.hints),
    timeout: numberOf(json.timeout),
  };
}

/** A descriptor list with its ids as bytes, for a browser without the JSON parsers. */
function descriptors(
  list: PublicKeyCredentialDescriptorJSON[] | undefined,
): PublicKeyCredentialDescriptor[] | undefined {
  return list?.map((entry) => ({
    id: fromBase64Url(entry.id),
    type: "public-key",
    transports: entry.transports
      ?.map((transport) => oneOf(TRANSPORTS, transport))
      .filter((transport) => transport !== undefined),
  }));
}

/** The JSON-form extensions as the browser takes them: the same, as they carry no bytes. */
function plainExtensions(
  extensions: AuthenticationExtensionsClientInputsJSON | undefined,
): AuthenticationExtensionsClientInputs | undefined {
  return (
    extensions && { appid: extensions.appid, credProps: extensions.credProps }
  );
}

/** Sign-in options from their JSON (`challenge` and `allowCredentials[].id` as bytes). */
export function requestOptionsFromJSON(
  json: JsonObject,
): PublicKeyCredentialRequestOptions {
  const options = readRequestOptions(json);
  if (typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function") {
    return PublicKeyCredential.parseRequestOptionsFromJSON(options);
  }
  return {
    ...options,
    challenge: fromBase64Url(options.challenge),
    allowCredentials: descriptors(options.allowCredentials),
    extensions: plainExtensions(options.extensions),
    userVerification: oneOf(REQUIREMENTS, options.userVerification),
  };
}

/** Registration options from their JSON (`challenge`, `user.id` and `excludeCredentials[].id` as bytes). */
export function creationOptionsFromJSON(
  json: JsonObject,
): PublicKeyCredentialCreationOptions {
  const options = readCreationOptions(json);
  if (typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function") {
    return PublicKeyCredential.parseCreationOptionsFromJSON(options);
  }
  return {
    ...options,
    challenge: fromBase64Url(options.challenge),
    user: { ...options.user, id: fromBase64Url(options.user.id) },
    excludeCredentials: descriptors(options.excludeCredentials),
    extensions: plainExtensions(options.extensions),
    attestation: oneOf(ATTESTATIONS, options.attestation),
  };
}

/** A credential's own JSON form, as JSON data (`toJSON()` answers plain JSON values). */
function asJsonObject<TValue>(value: TValue): JsonObject {
  const data = parseJson(JSON.stringify(value));
  if (!isObject(data)) {
    throw new TypeError("the credential's JSON form is not an object");
  }
  return data;
}

/** The binary fields of a credential's response, as base64url. */
function responseFields(response: AuthenticatorResponse): JsonObject {
  const fields: JsonObject = {
    clientDataJSON: toBase64Url(response.clientDataJSON),
  };
  if ("authenticatorData" in response) {
    const { authenticatorData } = response;
    if (authenticatorData instanceof ArrayBuffer) {
      fields.authenticatorData = toBase64Url(authenticatorData);
    }
  }
  if ("signature" in response && response.signature instanceof ArrayBuffer) {
    fields.signature = toBase64Url(response.signature);
  }
  if ("userHandle" in response && response.userHandle instanceof ArrayBuffer) {
    fields.userHandle = toBase64Url(response.userHandle);
  }
  if (
    "attestationObject" in response &&
    response.attestationObject instanceof ArrayBuffer
  ) {
    fields.attestationObject = toBase64Url(response.attestationObject);
  }
  if (
    typeof AuthenticatorAttestationResponse === "function" &&
    response instanceof AuthenticatorAttestationResponse &&
    typeof response.getTransports === "function"
  ) {
    fields.transports = response.getTransports();
  }
  return fields;
}

/** A credential as JSON, ready to send (binary fields as base64url). */
export function credentialToJSON(credential: PublicKeyCredential): JsonObject {
  if (typeof credential.toJSON === "function") {
    return asJsonObject(credential.toJSON());
  }
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    ...(credential.authenticatorAttachment === null
      ? {}
      : { authenticatorAttachment: credential.authenticatorAttachment }),
    clientExtensionResults: asJsonObject(
      credential.getClientExtensionResults(),
    ),
    response: responseFields(credential.response),
  };
}
