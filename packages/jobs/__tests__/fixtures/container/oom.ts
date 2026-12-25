/**
 * A hostile job that allocates memory and touches it until something stops
 * it: inside a container with a memory limit, the kernel's OOM killer.
 */
import { Buffer } from "node:buffer";

export default async () => {
  const held: Buffer[] = [];
  for (let i = 0; i < 64; i++) {
    // 16 MiB a step, filled so every page is really used.
    held.push(Buffer.alloc(16 * 1024 * 1024, i));
  }
  return `allocated ${held.length * 16} MiB and was not stopped`;
};
