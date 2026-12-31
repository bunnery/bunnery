import { z } from "zod";

// <locale>.machine.json: each message a machine wrote, by key.
const Machine = z.record(
  z.string(),
  z.object({ value: z.string(), translator: z.string(), at: z.string() }),
);

const written = Machine.parse(await Bun.file("locales/fr.machine.json").json());
for (const [key, { value, translator }] of Object.entries(written)) {
  console.log(`${key} (${translator}): ${value}`);
}
