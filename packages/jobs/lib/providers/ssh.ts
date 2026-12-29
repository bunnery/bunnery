/**
 * `@bunnery/jobs/providers/ssh`: summoning workers on hosts you already
 * have, over SSH. `sshSystemdRun` starts each unit as a transient systemd
 * user service with `systemd-run --user`.
 */
export { sshSystemdRun, type SshSystemdRunOptions } from "./ssh/systemd-run";
