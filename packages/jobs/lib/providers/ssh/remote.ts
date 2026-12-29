/**
 * The parts of `sshSystemdRun` that need no host: quoting for the remote
 * shell, the unit name, the host choice, the `ssh` options and the reading
 * of what `ssh`, `systemd-run` and `systemctl` answer.
 */
import { createHash } from "node:crypto";

/** The characters a word may hold and still pass a POSIX shell unquoted. */
const SAFE_WORD = /^[\w./=:,@%+-]+$/;

/**
 * Quotes one word for a POSIX shell: a safe word as it is, any other in
 * single quotes, each `'` written as `'\''`. The remote side reads it back
 * as exactly this word, whatever it holds.
 */
export function shellQuote(word: string): string {
  if (word !== "" && SAFE_WORD.test(word)) return word;
  return `'${word.replaceAll("'", String.raw`'\''`)}'`;
}

/** Joins words into one command line for a POSIX shell, each quoted. */
export function shellJoin(words: readonly string[]): string {
  return words.map(shellQuote).join(" ");
}

/** The alphabet of RFC 4648 base32, lower case: valid in a unit name and in a dedupe key. */
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** `bytes` in lower-case base32, without padding. */
function base32(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

/** What every unit name starts with, so a forced command can allow these alone. */
export const UNIT_PREFIX = "bun-jobs-";

/** The characters of a unit name after its prefix. */
export const UNIT_BODY = /^[a-z2-7]+$/;

/** The longest dedupe key the provider puts in a unit name. */
export const KEY_MAX_LENGTH = 64;

/** The characters a dedupe key may hold: a unit name's, lower case. */
export const KEY_CHARSET = "a-z0-9";

/**
 * The unit an attempt runs as: `bun-jobs-` and a base32 hash of the
 * namespace, the queue (or the group, for a shared unit) and the attempt's
 * dedupe key, joined by a byte no segment holds. One attempt is one unit on
 * one host, so a retried attempt finds its unit "already loaded"; the hash
 * keeps the name short, safe and free of collisions whatever the names are.
 */
export function unitName(
  /** The policy's namespace. */
  namespace: string,
  /** The queue, or the group of a shared unit. */
  owner: string,
  /** The attempt's dedupe key. */
  dedupeKey: string,
): string {
  const digest = createHash("sha256")
    .update(`${namespace}\0${owner}\0${dedupeKey}`)
    .digest();
  return `${UNIT_PREFIX}${base32(digest.subarray(0, 20))}`;
}

/** The host an attempt goes to: a hash of its key, so a retry goes to the same one. */
export function hostIndex(
  /** The attempt's dedupe key. */
  dedupeKey: string,
  /** How many hosts there are. */
  hosts: number,
): number {
  const digest = createHash("sha256").update(dedupeKey).digest();
  return digest.readUInt32BE(0) % hosts;
}

/** A host's entry in a known-hosts file: `host`, or `[host]:port` off port 22. */
export function knownHostsName(host: string, port: number): string {
  return port === 22 ? host : `[${host}]:${port}`;
}

/** What `ssh` is run with, before the destination. */
export interface SshOptionsInput {
  /** The known-hosts file the provider wrote. */
  knownHostsFile: string;
  /** The private key's path. */
  identityFile: string;
  /** The port. */
  port: number;
  /** The directory for multiplexed connections, when `multiplex` is on. */
  controlDir: string | undefined;
}

/**
 * The options every call pins on the command line, where they override any
 * `ssh_config`: no prompt, the host key checked against the provider's own
 * file and never added, the configured identity alone, and bounded waits.
 */
export function sshOptions(input: SshOptionsInput): string[] {
  const options = [
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    `UserKnownHostsFile=${input.knownHostsFile}`,
    "-o",
    "GlobalKnownHostsFile=/dev/null",
    "-o",
    "IdentitiesOnly=yes",
    "-i",
    input.identityFile,
    "-o",
    "ConnectTimeout=10",
    "-o",
    "ServerAliveInterval=15",
    "-p",
    String(input.port),
  ];
  if (input.controlDir !== undefined) {
    options.push(
      "-o",
      "ControlMaster=auto",
      "-o",
      `ControlPath=${input.controlDir}/%C`,
      "-o",
      "ControlPersist=60",
    );
  }
  return options;
}

/** What `systemd-run` answers when a unit of that name is loaded. */
const ALREADY_LOADED = /was already loaded or has a fragment file/;

/** Whether a failed start was a unit of that name already loaded: the attempt's own unit. */
export function isAlreadyLoaded(stderr: string): boolean {
  return ALREADY_LOADED.test(stderr);
}

/** How `ssh` itself failed (exit 255), read from its own messages. */
export type SshFailure =
  "auth" | "host-key" | "refused" | "resolve" | "timeout" | "dropped" | "other";

/**
 * Reads `ssh`'s stderr after an exit of 255. Its messages are OpenSSH's own
 * wording, matched loosely: a client of another version that words them
 * otherwise reads as `"other"`, a transient failure.
 */
export function sshFailure(stderr: string): SshFailure {
  if (
    /Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|No .* host key is known/i.test(
      stderr,
    )
  ) {
    return "host-key";
  }
  if (/Permission denied|Too many authentication failures/i.test(stderr)) {
    return "auth";
  }
  if (/Could not resolve hostname|Name or service not known/i.test(stderr)) {
    return "resolve";
  }
  if (/Connection refused/i.test(stderr)) return "refused";
  if (/timed out/i.test(stderr)) return "timeout";
  if (
    /kex_exchange_identification|Connection reset|Connection closed by/i.test(
      stderr,
    )
  ) {
    return "dropped";
  }
  return "other";
}

/** One unit's properties, as `systemctl show` prints them. */
export interface UnitProperties {
  /** `loaded`, `not-found`, … */
  LoadState?: string;
  /** `active`, `activating`, `deactivating`, `inactive`, `failed`. */
  ActiveState?: string;
  /** The type-specific state: `running`, `dead`, `failed`, … */
  SubState?: string;
  /** `success`, `exit-code`, `signal`, `timeout`, … */
  Result?: string;
  /** The main process's exit status. */
  ExecMainStatus?: string;
}

/**
 * Splits `systemctl show`'s output for several units: one `KEY=value` block
 * per unit, in the order asked, separated by a blank line.
 */
export function parseShow(output: string): UnitProperties[] {
  const blocks: UnitProperties[] = [];
  let current: Record<string, string> | undefined;
  for (const line of output.split("\n")) {
    if (line.trim() === "") {
      if (current !== undefined) blocks.push(current);
      current = undefined;
      continue;
    }
    const at = line.indexOf("=");
    if (at <= 0) continue;
    current ??= {};
    current[line.slice(0, at)] = line.slice(at + 1);
  }
  if (current !== undefined) blocks.push(current);
  return blocks;
}
