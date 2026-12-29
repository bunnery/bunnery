/**
 * A fake `ssh` client: it reads the command line as OpenSSH does, checks
 * the destination's host key against the `UserKnownHostsFile` it was given,
 * answers a configured fault the way OpenSSH words it, and otherwise runs
 * the remote command with `sh -c` on this machine, as `sshd` hands it to
 * the user's shell. Its `PATH` puts the fake `systemd-run`, `systemctl` and
 * `loginctl` first, unless the config asks for the real ones.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fakeDir, logCall, readConfig } from "./state";

/** Options that take an argument, as `ssh` parses them. */
const WITH_ARGUMENT = new Set(["-o", "-i", "-p", "-l", "-F", "-J", "-E"]);

const args = process.argv.slice(2);
const options: Record<string, string> = {};
let identity: string | undefined;
let port = 22;
let user: string | undefined;
let destination: string | undefined;
let index = 0;
while (index < args.length) {
  const arg = args[index];
  if (arg === "--") {
    index += 1;
    break;
  }
  if (destination === undefined && WITH_ARGUMENT.has(arg)) {
    const value = args[index + 1] ?? "";
    if (arg === "-o") {
      const at = value.indexOf("=");
      options[value.slice(0, at)] = value.slice(at + 1);
    } else if (arg === "-i") {
      identity = value;
    } else if (arg === "-p") {
      port = Number(value);
    } else if (arg === "-l") {
      user = value;
    }
    index += 2;
    continue;
  }
  if (destination === undefined && arg.startsWith("-")) {
    index += 1;
    continue;
  }
  if (destination === undefined) {
    destination = arg;
    index += 1;
    continue;
  }
  break;
}
const command = args.slice(index).join(" ");
const dir = fakeDir();
const config = readConfig(dir);
if (destination?.includes("@") === true) {
  [user, destination] = destination.split("@") as [string, string];
}
const host = destination ?? "";
const name = port === 22 ? host : `[${host}]:${port}`;
logCall({ host, port, user, identity, options, command }, dir);

/** Exits as `ssh` does when it failed itself. */
function fail(message: string): never {
  process.stderr.write(`${message}\r\n`);
  process.exit(255);
}

const entry = config.hosts[`${host}:${port}`];
if (entry === undefined) {
  fail(`ssh: Could not resolve hostname ${host}: Name or service not known`);
}
switch (entry.fault) {
  case "resolve":
    fail(`ssh: Could not resolve hostname ${host}: Name or service not known`);
  case "refused":
    fail(`ssh: connect to host ${host} port ${port}: Connection refused`);
  case "timeout":
    fail(`ssh: connect to host ${host} port ${port}: Connection timed out`);
  case "dropped":
    fail(`kex_exchange_identification: read: Connection reset by peer`);
  default:
}
const knownHosts = options.UserKnownHostsFile;
const lines =
  knownHosts !== undefined && existsSync(knownHosts)
    ? readFileSync(knownHosts, "utf8").split("\n")
    : [];
if (
  options.StrictHostKeyChecking !== "yes" ||
  !lines.includes(`${name} ${entry.key}`)
) {
  fail(
    `No ED25519 host key is known for ${name} and you have requested strict checking.\r\nHost key verification failed.`,
  );
}
if (
  entry.fault === "denied" ||
  user !== entry.user ||
  identity === undefined ||
  !existsSync(identity)
) {
  fail(`${user ?? "?"}@${host}: Permission denied (publickey).`);
}

// The remote side: the user's shell, with a login's bare environment.
const home = join(dir, "home", host.replaceAll(/[^\w.-]/g, "_"));
mkdirSync(home, { recursive: true });
const path =
  config.realSystemd === true || entry.fault === "no-systemd"
    ? entry.fault === "no-systemd"
      ? join(dir, "empty-bin")
      : "/usr/bin:/bin"
    : `${join(dir, "bin")}:/usr/bin:/bin`;
mkdirSync(join(dir, "empty-bin"), { recursive: true });
const shell = Bun.spawn(
  config.forcedCommand === undefined
    ? ["/bin/sh", "-c", command]
    : ["/bin/sh", config.forcedCommand],
  {
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
    cwd: home,
    env: {
      PATH: path,
      HOME: home,
      FAKE_SSH_DIR: dir,
      FAKE_HOST: `${host}:${port}`,
      ...(config.forcedCommand === undefined
        ? {}
        : { SSH_ORIGINAL_COMMAND: command }),
      USER: entry.user,
      LOGNAME: entry.user,
      // The real user manager is reached through the caller's session bus.
      ...(config.realSystemd === true
        ? {
            XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? "",
            DBUS_SESSION_BUS_ADDRESS:
              process.env.DBUS_SESSION_BUS_ADDRESS ?? "",
          }
        : {}),
    },
  },
);
process.exit(await shell.exited);
