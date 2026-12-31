#!/usr/bin/env bun
/**
 * `bun create bunnery`: Bun runs the package `create-bunnery`, and this is
 * all it is. The command is @bunnery/create's, run with the same arguments,
 * so the two names make the same app.
 */
import process from "node:process";
import { main } from "@bunnery/create/lib/cli";

process.exitCode = await main(process.argv.slice(2), {
  io: {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  },
});
