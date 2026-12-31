/**
 * Reads the configuration `authUi()` inlined into the page, and checks the
 * parts the pages rely on before their first request, so a stale or
 * hand-edited shell fails with a message instead of a blank page.
 */
import type { JsonValue } from "@bunnery/contract";
import type { AuthUiConfig } from "../../lib/auth/browser/config";
import { parseJson } from "@bunnery/contract";
import { isServedEncryptionOrNull } from "../kit/servedEncryption";
import {
  AUTH_UI_CONFIG_ELEMENT_ID,
  isAuthUiDescription,
} from "../../lib/auth/browser/config";

/** The injected configuration was missing or malformed. */
export class AuthUiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthUiConfigError";
  }
}

/** Any value a field can hold before it is checked. */
type Unchecked =
  string | number | boolean | bigint | symbol | object | null | undefined;

/** An object's own fields, by name, before they are checked. */
type Fields = Readonly<Record<string, Unchecked>>;

/** Whether `value` is a plain object (not an array): its fields are then whatever they hold. */
function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The configuration as the pages read it: the fields `parseAuthUiConfig`
 * checked, and the rest as the server resolved them.
 */
function configView(
  fields: Fields,
  checked: Pick<AuthUiConfig, "description">,
): AuthUiConfig {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the configuration authUi() resolved and inlined; its server checked every field
  return { ...fields, ...checked } as AuthUiConfig;
}

/** Checks `value` as a configuration; throws {@link AuthUiConfigError} naming what is wrong. */
export function parseAuthUiConfig(value: unknown): AuthUiConfig {
  if (!isFields(value)) {
    throw new AuthUiConfigError("The UI configuration is not an object.");
  }
  if (value.version !== 1) {
    throw new AuthUiConfigError(
      `Unsupported UI configuration version ${JSON.stringify(value.version)} (expected 1).`,
    );
  }
  for (const key of [
    "title",
    "basePath",
    "assetsPath",
    "afterSignIn",
    "returnParam",
  ] as const) {
    if (typeof value[key] !== "string") {
      throw new AuthUiConfigError(
        `The UI configuration's "${key}" is not a string.`,
      );
    }
  }
  const description = value.description;
  if (!isAuthUiDescription(description)) {
    throw new AuthUiConfigError(
      "The UI configuration's description is missing or from another version of @bunnery/auth.",
    );
  }
  return configView(value, { description });
}

/**
 * Reads and checks the configuration in `doc`: the served page's, so its
 * `encryption` too, which a mount (given its own `encryptor`) never reads.
 */
export function readAuthUiConfig(doc: Document = document): AuthUiConfig {
  const element = doc.getElementById(AUTH_UI_CONFIG_ELEMENT_ID);
  if (element === null) {
    throw new AuthUiConfigError(
      `The page has no #${AUTH_UI_CONFIG_ELEMENT_ID} element.`,
    );
  }
  let parsed: JsonValue;
  try {
    parsed = parseJson(element.textContent ?? "");
  } catch {
    throw new AuthUiConfigError("The UI configuration is not valid JSON.");
  }
  const config = parseAuthUiConfig(parsed);
  // Missing in a config from before the option: plain requests.
  const encryption = config.encryption ?? null;
  if (!isServedEncryptionOrNull(encryption)) {
    throw new AuthUiConfigError(
      `The UI configuration's "encryption" must be null or { publicKeys, audience? }.`,
    );
  }
  return { ...config, encryption };
}
