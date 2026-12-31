/**
 * The sensitive endpoints' keys (layers.md L2.3, L11.4): the attempted
 * username and a code's destination keyed by their HMAC under the engine's
 * `secret`, never stored in clear; and the device cookie, signed with the
 * same secret, naming a device and the username it signed in as.
 *
 * Processes that share a store must share the secret, or their keys for
 * one username differ and their device cookies do not verify each other's.
 */
import { Buffer } from "node:buffer";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isArray } from "@bunnery/common";

/** The default device cookie's name. */
export const DEFAULT_DEVICE_COOKIE = "__Host-bun-security-device";

/** The shortest secret accepted, in bytes. */
export const MIN_SECRET_BYTES = 32;

/** One keying secret: at least {@link MIN_SECRET_BYTES} bytes. */
export type KeyingSecret = string | Uint8Array;

/**
 * A keying secret, or a list of them while one is rotated out: the current
 * secret first, then the previous ones still in use.
 */
export type KeyingSecrets = KeyingSecret | readonly KeyingSecret[];

/** A secret's bytes, checked; a `TypeError` for one too short. */
export function secretBytes(secret: KeyingSecret, name = "secret"): Uint8Array {
  const bytes =
    typeof secret === "string" ? new TextEncoder().encode(secret) : secret;
  if (!(bytes instanceof Uint8Array) || bytes.length < MIN_SECRET_BYTES) {
    throw new TypeError(
      `@bunnery/security: ${name} must be at least ${MIN_SECRET_BYTES} bytes (a string or a Uint8Array)`,
    );
  }
  return bytes;
}

/** Whether two secrets hold the same bytes. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The bytes of each secret in `secrets`, the current one first, checked: a
 * `TypeError` for an empty list, an entry too short, or one repeated.
 */
export function secretList(secrets: KeyingSecrets): Uint8Array[] {
  if (!isArray(secrets)) return [secretBytes(secrets)];
  const list = secrets;
  if (list.length === 0) {
    throw new TypeError(
      "@bunnery/security: secret is an empty list; give the current secret first, then the previous ones still in use",
    );
  }
  const out: Uint8Array[] = [];
  for (let i = 0; i < list.length; i++) {
    const bytes = secretBytes(list[i], `secret[${i}]`);
    const repeated = out.findIndex((seen) => sameBytes(seen, bytes));
    if (repeated !== -1) {
      throw new TypeError(
        `@bunnery/security: secret[${i}] repeats secret[${repeated}]; list each secret once, the current one first`,
      );
    }
    out.push(bytes);
  }
  return out;
}

/** No previous keyrings: one secret. */
const NO_KEYRINGS: readonly Keyring[] = Object.freeze([]);

/** A device cookie, verified. */
export interface Device {
  /** Its id. */
  readonly id: string;
  /** When it was issued, epoch ms. */
  readonly issuedAt: number;
}

/**
 * HMACs and device cookies under the current secret, with a keyring per
 * previous secret ({@link previous}) for what was keyed before a rotation.
 */
export class Keyring {
  /** The current secret: every new key and cookie is made with it. */
  readonly #secret: Uint8Array;
  /**
   * A keyring per previous secret, newest first; empty with one secret.
   * Read only to match what was keyed before a rotation, never to key
   * anything new.
   */
  readonly previous: readonly Keyring[];

  constructor(
    /**
     * The secret, or the current one then the previous ones; a random one
     * of this process's own when undefined.
     */
    secret: KeyingSecrets | undefined,
  ) {
    const secrets =
      secret === undefined
        ? [randomBytes(MIN_SECRET_BYTES)]
        : secretList(secret);
    // `secretList` refuses an empty list.
    this.#secret = secrets[0];
    this.previous =
      secrets.length === 1
        ? NO_KEYRINGS
        : Object.freeze(secrets.slice(1).map((each) => new Keyring(each)));
  }

  /** `HMAC(secret, label|value)`, hex, 128 bits. */
  #mac(label: string, value: string): string {
    return createHmac("sha256", this.#secret)
      .update(`${label}|${value}`)
      .digest("hex")
      .slice(0, 32);
  }

  /** The key of an attempted username: its HMAC, trimmed and in lower case. */
  username(username: string): string {
    return this.#mac("username", username.trim().toLowerCase());
  }

  /**
   * The key of an API key's id: its HMAC, so the id is
   * never stored or shared in clear (limits, bans, distinct counts).
   */
  apiKey(id: string): string {
    return this.#mac("apiKey", id);
  }

  /**
   * The key of a user id from `identify()`: its HMAC, so the id is never
   * kept, shared or reported in clear (limits, counted rules, bans, list
   * hits, `Decision.subject.user`), as API key ids are.
   */
  user(id: string): string {
    return this.#mac("user", id);
  }

  /** The key of a destination (an email address, a phone number), normalised. */
  destination(destination: string): string {
    return this.#mac("destination", normaliseDestination(destination));
  }

  /** The key of a destination's prefix: an email's domain, a phone number's first six characters (`+` and five digits). */
  destinationPrefix(destination: string): string | undefined {
    const normal = normaliseDestination(destination);
    const at = normal.lastIndexOf("@");
    const prefix =
      at === -1
        ? normal.startsWith("+")
          ? normal.slice(0, 6)
          : normal.slice(0, 5)
        : normal.slice(at + 1);
    return prefix === "" ? undefined : this.#mac("prefix", prefix);
  }

  /** A new device cookie's value for `usernameKey`, issued at `now`. */
  issueDevice(usernameKey: string, now: number): string {
    const id = randomBytes(16).toString("base64url");
    const tag = this.#mac("device-user", usernameKey).slice(0, 16);
    const issued = now.toString(36);
    const body = `${id}.${tag}.${issued}`;
    return `${body}.${this.#sign(body)}`;
  }

  /**
   * `device`'s cookie value for `usernameKey` signed under this secret: the
   * same id and issue time, so a cookie verified under a previous secret is
   * moved to this one without living longer.
   */
  reissueDevice(usernameKey: string, device: Device): string {
    const tag = this.#mac("device-user", usernameKey).slice(0, 16);
    const body = `${device.id}.${tag}.${device.issuedAt.toString(36)}`;
    return `${body}.${this.#sign(body)}`;
  }

  /** The signature of a device cookie's body. */
  #sign(body: string): string {
    return createHmac("sha256", this.#secret)
      .update(`device|${body}`)
      .digest("base64url")
      .slice(0, 32);
  }

  /**
   * The device a cookie's `value` names, when it is signed with this
   * secret, issued for `usernameKey`, and younger than `maxAge`.
   */
  verifyDevice(
    value: string,
    usernameKey: string,
    now: number,
    maxAge: number,
  ): Device | undefined {
    if (value.length > 256) return undefined;
    const parts = value.split(".");
    if (parts.length !== 4) return undefined;
    // Four parts, as checked.
    const id = parts[0];
    const tag = parts[1];
    const issued = parts[2];
    const signature = parts[3];
    const expected = this.#sign(`${id}.${tag}.${issued}`);
    const given = Buffer.from(signature);
    const wanted = Buffer.from(expected);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      return undefined;
    }
    if (tag !== this.#mac("device-user", usernameKey).slice(0, 16)) {
      return undefined;
    }
    const issuedAt = Number.parseInt(issued, 36);
    if (
      !Number.isFinite(issuedAt) ||
      issuedAt > now + 60_000 ||
      now - issuedAt > maxAge
    ) {
      return undefined;
    }
    return { id, issuedAt };
  }

  /**
   * The device a cookie signed under a previous secret names (one issued
   * before a rotation), for `username` as it was attempted (keyed here under
   * each previous secret in turn), or `undefined`; see {@link verifyDevice}.
   */
  verifyPreviousDevice(
    value: string,
    username: string,
    now: number,
    maxAge: number,
  ): Device | undefined {
    for (const keyring of this.previous) {
      const device = keyring.verifyDevice(
        value,
        keyring.username(username),
        now,
        maxAge,
      );
      if (device !== undefined) return device;
    }
    return undefined;
  }
}

/** A destination as it is keyed: trimmed, lower case, a phone number's spaces, dots, dashes and brackets removed. */
export function normaliseDestination(destination: string): string {
  const trimmed = destination.trim().toLowerCase();
  return trimmed.includes("@") ? trimmed : trimmed.replace(/[\s().-]/g, "");
}

/** The value of cookie `name` in a `Cookie` header, if sent. */
export function cookieValue(
  header: string | undefined,
  name: string,
): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(";")) {
    const equals = part.indexOf("=");
    if (equals === -1) continue;
    if (part.slice(0, equals).trim() === name) {
      return part.slice(equals + 1).trim();
    }
  }
  return undefined;
}
