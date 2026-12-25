/**
 * A hostile job looking for a way to drive the container engine: its
 * sockets at their usual places, and the variables that point a CLI at one.
 */
import { existsSync } from "node:fs";
import { connect } from "node:net";
import process from "node:process";

/** The usual places an engine's socket is found. */
const SOCKETS = [
  "/var/run/docker.sock",
  "/run/docker.sock",
  "/run/podman/podman.sock",
  "/run/containerd/containerd.sock",
];

export default async () => ({
  found: SOCKETS.filter((path) => existsSync(path)),
  variables: ["DOCKER_HOST", "CONTAINER_HOST", "DOCKER_CONTEXT"].filter(
    (name) => process.env[name] !== undefined,
  ),
  connect: await new Promise<string>((resolve) => {
    const socket = connect("/var/run/docker.sock");
    socket.on("connect", () => {
      socket.destroy();
      resolve("CONNECTED");
    });
    socket.on("error", (error) => {
      resolve((error as { code?: string }).code ?? String(error));
    });
  }),
});
