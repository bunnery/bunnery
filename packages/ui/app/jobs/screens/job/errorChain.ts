import type { JsonValue } from "@bunnery/contract";
import type { ErrorDto } from "../../api/types";

/** How many causes are followed; the API itself stops at five. */
const MAX_CAUSES = 5;

/** The error and its causes, outermost first. */
export function causeChain(error: ErrorDto): ErrorDto[] {
  const chain: ErrorDto[] = [error];
  let current = readCause(error.cause);
  while (current && chain.length <= MAX_CAUSES) {
    chain.push(current);
    current = readCause(current.cause);
  }
  return chain;
}

/**
 * A cause as an error, or `undefined` when it is not one. The API's document
 * types a cause as any JSON value; the API sends an error's shape (a `name`
 * and a `message`), and anything else ends the chain.
 */
export function readCause(value: JsonValue | undefined): ErrorDto | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const { name, message, code, stack, data, cause } = value;
  if (typeof name !== "string" || typeof message !== "string") {
    return undefined;
  }
  return {
    name,
    message,
    ...(typeof code === "string" || typeof code === "number" ? { code } : {}),
    ...(typeof stack === "string" ? { stack } : {}),
    ...(typeof data === "object" && data !== null && !Array.isArray(data)
      ? { data }
      : {}),
    ...(cause === undefined ? {} : { cause }),
  };
}
