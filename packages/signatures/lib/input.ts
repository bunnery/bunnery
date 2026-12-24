/** The `Signature-Input` field (RFC 9421 §4.1): reading and writing it. */
import type { BareItem, InnerList, Parameters } from "./structured";
import type { SignatureInput, SignatureParams } from "./types";
import { isInnerList, parseDictionary, serializeInnerList } from "./structured";

/** The most characters a `Signature-Input` or `Signature` field may have. */
export const MAX_FIELD_LENGTH = 8192;

/** The most signatures one field may hold. */
export const MAX_SIGNATURES = 4;

/** A component name: a derived component (`@method`) or a field name, in lower case. */
const COMPONENT = /^@?[\w!#$%&'*+.^`|~-]+$/;

/** The parameters whose type RFC 9421 §2.3 fixes: integers. */
const INTEGER_PARAMS = new Set(["created", "expires"]);

/** The parameters whose type RFC 9421 §2.3 fixes: strings. */
const STRING_PARAMS = new Set(["nonce", "keyid", "alg", "tag"]);

/** Whether `name` may be a covered component's name. */
export function isComponentName(name: string): boolean {
  return COMPONENT.test(name) && name === name.toLowerCase();
}

/** The known parameters of `params`, or `undefined` when one has the wrong type. */
function knownParams(params: Parameters): SignatureParams | undefined {
  const created = params.get("created");
  const expires = params.get("expires");
  const nonce = params.get("nonce");
  const keyid = params.get("keyid");
  const alg = params.get("alg");
  const tag = params.get("tag");
  if (
    (created !== undefined && typeof created !== "number") ||
    (expires !== undefined && typeof expires !== "number") ||
    (nonce !== undefined && typeof nonce !== "string") ||
    (keyid !== undefined && typeof keyid !== "string") ||
    (alg !== undefined && typeof alg !== "string") ||
    (tag !== undefined && typeof tag !== "string")
  )
    return undefined;
  // One shape for every signature, each member present.
  return { created, expires, nonce, keyid, alg, tag };
}

/**
 * Reads a `Signature-Input` field into its signatures, by label, in the
 * order they were sent. Answers `undefined` when the field does not parse as
 * a Structured Fields dictionary of inner lists of strings, when a
 * parameter RFC 9421 types has another type, when a label is given twice,
 * or when it is over 8192 characters or holds more than four signatures.
 *
 * A covered component with parameters of its own (`"content-type";sf`,
 * `"@query-param";name="id"`) is not supported, and fails the same way.
 *
 * ```ts
 * const inputs = parseSignatureInput(request.headers.get("signature-input") ?? "");
 * inputs?.get("sig1")?.params.keyid; // "k_2xq7c9d0vf"
 * ```
 *
 * @param field The field's value; several instances joined by `", "`.
 */
export function parseSignatureInput(
  field: string,
): ReadonlyMap<string, SignatureInput> | undefined {
  if (field.length > MAX_FIELD_LENGTH) return undefined;
  const dictionary = parseDictionary(field, MAX_SIGNATURES);
  if (dictionary === undefined || dictionary.size === 0) return undefined;
  const out = new Map<string, SignatureInput>();
  for (const [label, member] of dictionary) {
    if (!isInnerList(member)) return undefined;
    const components: string[] = [];
    for (const item of member.items) {
      if (typeof item.value !== "string" || item.params.size > 0)
        return undefined;
      components.push(item.value);
    }
    const params = knownParams(member.params);
    const value = serializeInnerList(member);
    if (params === undefined || value === undefined) return undefined;
    out.set(label, { components, params, value });
  }
  return out;
}

/**
 * Writes a signature's components and parameters as a `Signature-Input`
 * member value, without its label: `("@method" "@target-uri");created=1700000000;keyid="k1"`.
 * The parameters keep the order of `params`' keys. The field is the label,
 * `=`, and this: `Signature-Input: sig1=("@method" …)`.
 *
 * Throws a `TypeError` for a component that is not a lower-case name, a
 * component listed twice, `@signature-params` among them, an integer
 * parameter that is not a whole number of seconds, or a string parameter
 * with a character a field may not hold.
 */
export function serializeSignatureInput(
  input: Pick<SignatureInput, "components" | "params">,
): string {
  const seen = new Set<string>();
  const items = input.components.map((name) => {
    if (typeof name !== "string" || !isComponentName(name))
      throw new TypeError(
        `${JSON.stringify(name)} is not a component name: a derived component such as "@method", or a field name in lower case`,
      );
    if (name === "@signature-params")
      throw new TypeError(
        '"@signature-params" is always the last line of the signature base, and may not be listed as a component',
      );
    if (seen.has(name))
      throw new TypeError(`the component "${name}" is listed twice`);
    seen.add(name);
    return { value: name, params: new Map<string, BareItem>() };
  });
  const params: Parameters = new Map();
  for (const [key, value] of Object.entries(input.params)) {
    if (value === undefined) continue;
    if (INTEGER_PARAMS.has(key)) {
      if (!Number.isSafeInteger(value) || (value as number) < 0)
        throw new TypeError(
          `the parameter ${key} must be a whole number of seconds since the epoch, not ${JSON.stringify(value)}`,
        );
    } else if (STRING_PARAMS.has(key)) {
      if (typeof value !== "string")
        throw new TypeError(`the parameter ${key} must be a string`);
    } else continue;
    params.set(key, value as BareItem);
  }
  const list: InnerList = { items, params };
  const out = serializeInnerList(list);
  if (out === undefined)
    throw new TypeError(
      "a string parameter holds a character a field may not: only printable ASCII",
    );
  return out;
}
