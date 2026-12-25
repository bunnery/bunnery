/**
 * A hostile job that starts processes until the system refuses one, then
 * reports how many it got and why it stopped. Run only inside a container,
 * whose pids limit is what stops it.
 */
export default async () => {
  const children: ReturnType<typeof Bun.spawn>[] = [];
  let stopped = "never refused";
  for (let i = 0; i < 2048; i++) {
    try {
      children.push(
        Bun.spawn(["sleep", "30"], { stdout: "ignore", stderr: "ignore" }),
      );
    } catch (error) {
      stopped = (error as { code?: string }).code ?? String(error);
      break;
    }
  }
  for (const child of children) {
    child.kill("SIGKILL");
  }
  return { started: children.length, stopped };
};
