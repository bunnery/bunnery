import { parseJson } from "@bunnery/contract";
import type { JsonObject, JsonValue } from "@bunnery/contract";

/** The settings this app runs with. */
interface Settings {
  name: string;
  port: number;
  tags: string[];
}

/** A guard: is this JSON value an object? */
function isObject(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A reader: Settings, or a TypeError naming what is wrong. */
export function readSettings(value: JsonValue): Settings {
  if (!isObject(value)) {
    throw new TypeError("settings must be an object");
  }
  const { name, port, tags = [] } = value;
  if (typeof name !== "string") {
    throw new TypeError("settings.name must be text");
  }
  if (typeof port !== "number" || !Number.isInteger(port)) {
    throw new TypeError("settings.port must be a whole number");
  }
  if (!Array.isArray(tags)) {
    throw new TypeError("settings.tags must be a list");
  }
  const texts = tags.filter((tag) => typeof tag === "string");
  if (texts.length !== tags.length) {
    throw new TypeError("settings.tags must be text");
  }
  return { name, port, tags: texts };
}

if (import.meta.main) {
  const text = await Bun.file("settings.json").text();
  // A JsonValue, not any: it must be narrowed before use.
  const value = parseJson(text);
  const settings = readSettings(value);
  console.log(`${settings.name} on port ${settings.port}`);
  console.log(`tags: ${settings.tags.join(", ")}`);
}
