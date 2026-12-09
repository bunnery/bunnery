import { existsSync } from "node:fs";

/**
 * The hint `listen()` gives when it binds the loopback default inside a
 * container (#1083). @bunnery/common's and @bunnery/nest's adapters both call
 * {@link containerListenHint}; neither the check nor the hint is an option.
 *
 * `listen(port)` binds `127.0.0.1`, where Express and Node bind every
 * interface. On a laptop that is the safer default; in a container nothing
 * outside it can connect, and the server's own logs look healthy. So, once
 * per process, a `listen()` given no hostname in a process that looks
 * containerised says so.
 */

/** Files a container runtime leaves at the root: Docker's, then Podman's. */
const CONTAINER_FILES = ["/.dockerenv", "/run/.containerenv"] as const;

/**
 * Whether this process looks like it runs in a container: Docker's or
 * Podman's marker file exists, or Kubernetes set `KUBERNETES_SERVICE_HOST`.
 */
function looksContainerised(): boolean {
  return (
    Boolean(Bun.env.KUBERNETES_SERVICE_HOST) ||
    CONTAINER_FILES.some((path) => existsSync(path))
  );
}

/** The check in use: {@link looksContainerised} unless a test replaced it. */
let isContainer: () => boolean = looksContainerised;

/** Set once the hint has been given: it is given once per process. */
let hinted = false;

/**
 * The hint's text for a server bound at `hostname:port` with no hostname
 * passed, when the process looks containerised and the hint has not been
 * given yet; `undefined` otherwise. Answering it counts as giving it, so the
 * caller logs what it gets.
 *
 * @internal
 */
export function containerListenHint(
  /** Whether the caller passed a hostname; a passed one is never questioned. */
  hostnameGiven: boolean,
  /** The address the server bound. */
  hostname: string,
  /** The port it bound. */
  port: number,
): string | undefined {
  if (hostnameGiven || hinted || !isContainer()) {
    return undefined;
  }
  hinted = true;
  return `Listening on ${hostname}:${port}, which only this container can reach: listen() binds 127.0.0.1 when given no hostname. To accept connections from outside the container, pass one: listen(${port}, "0.0.0.0").`;
}

/**
 * For tests: replaces the container check (the real one when `check` is
 * omitted) and forgets that the hint was given. Returns a function that
 * puts the real check back and forgets again.
 *
 * @internal
 */
export function setContainerCheckForTests(check?: () => boolean): () => void {
  isContainer = check ?? looksContainerised;
  hinted = false;
  return () => {
    isContainer = looksContainerised;
    hinted = false;
  };
}
