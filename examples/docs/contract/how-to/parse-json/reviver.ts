import { parseJson } from "@bunnery/contract";
import type { JsonReviver } from "@bunnery/contract";
import { readSettings } from "./read";

// Called for each member, innermost first. It answers
// JSON, so the result is still a JsonValue.
const trim: JsonReviver = (_key, value) =>
  typeof value === "string" ? value.trim() : value;

const text = await Bun.file("settings.json").text();
const settings = readSettings(parseJson(text, trim));
console.log(JSON.stringify(settings));
