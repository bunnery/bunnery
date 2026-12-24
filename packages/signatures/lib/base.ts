/** The signature base (RFC 9421 §2.5): what a signature is made over. */
import type { SignatureInput, SignedMessage } from "./types";
import { isComponentName, serializeSignatureInput } from "./input";

/** Why a signature base could not be built. */
export interface BaseFailure {
  /** The reason, in a sentence a developer can act on. */
  readonly problem: string;
  /** Whether it is a covered field the message does not have (else the components are wrong). */
  readonly missing: boolean;
}

/** Whether every character of `value` may stand in a base line: printable ASCII or a tab. */
function isLineSafe(value: string): boolean {
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at);
    if ((code < 0x20 && code !== 0x09) || code > 0x7e) return false;
  }
  return true;
}

/** A failure that is not a missing field. */
function malformed(problem: string): BaseFailure {
  return { problem, missing: false };
}

/**
 * Builds the base, or answers why it cannot: the shared core of
 * {@link signatureBase} and the verifier, which must not throw.
 *
 * @param paramsValue The `@signature-params` value: the member as serialised.
 */
export function buildBase(
  message: SignedMessage,
  components: readonly string[],
  paramsValue: string,
): string | BaseFailure {
  let url: URL | undefined;
  const seen = new Set<string>();
  let base = "";
  for (const name of components) {
    if (!isComponentName(name))
      return malformed(
        `${JSON.stringify(name)} is not a component name: a derived component such as "@method", or a field name in lower case`,
      );
    if (seen.has(name))
      return malformed(`the component "${name}" is listed twice`);
    seen.add(name);
    let value: string;
    if (name.charCodeAt(0) === 0x40) {
      if (name === "@method") value = message.method;
      else if (name === "@signature-params")
        return malformed(
          '"@signature-params" is always the last line of the signature base, and may not be listed as a component',
        );
      else {
        if (url === undefined) {
          try {
            url = new URL(message.url);
          } catch {
            return malformed(
              `the message's url ${JSON.stringify(message.url)} is not an absolute URL`,
            );
          }
          // A fragment is never sent, so no target URI holds one.
          url.hash = "";
        }
        switch (name) {
          case "@target-uri":
            value = url.href;
            break;
          case "@authority":
            value = url.host;
            break;
          case "@scheme":
            value = url.protocol.slice(0, -1);
            break;
          case "@request-target":
            value = url.pathname + url.search;
            break;
          case "@path":
            value = url.pathname;
            break;
          case "@query":
            value = url.search === "" ? "?" : url.search;
            break;
          default:
            return malformed(
              `the component "${name}" is not supported: a request signature covers @method, @target-uri, @authority, @scheme, @request-target, @path, @query and fields`,
            );
        }
      }
    } else {
      const field = message.headers.get(name);
      if (field === null)
        return {
          problem: `the field "${name}" is covered but not in the message`,
          missing: true,
        };
      value = field.trim();
    }
    if (!isLineSafe(value))
      return malformed(
        `the value of "${name}" holds a character a signature base may not: only printable ASCII`,
      );
    base += `"${name}": ${value}\n`;
  }
  if (!isLineSafe(paramsValue))
    return malformed(
      "the signature parameters hold a character a signature base may not: only printable ASCII",
    );
  return `${base}"@signature-params": ${paramsValue}`;
}

/**
 * The signature base of `message` for one signature (RFC 9421 §2.5): a line
 * `"<component>": <value>` for each covered component, in order, then
 * `"@signature-params": <the Signature-Input member>`, joined by line feeds,
 * with no line feed at the end. A signer signs these bytes; a verifier
 * builds the same and checks the signature over them.
 *
 * Print it when a signature does not verify: the line that differs from the
 * server's is the cause. The usual one is `@target-uri`: sign the URL you
 * send to, with its query in the order you send it.
 *
 * ```ts
 * const input = { components: ["@method", "@target-uri"], params: { created: 1700000000, keyid: "k1" } };
 * console.log(signatureBase(request, input));
 * // "@method": POST
 * // "@target-uri": https://api.example.com/orders?page=2
 * // "@signature-params": ("@method" "@target-uri");created=1700000000;keyid="k1"
 * ```
 *
 * Throws an `Error` when the base cannot be built: a covered field the
 * message does not have, a component listed twice or not supported, or a
 * value that is not printable ASCII. Components with parameters
 * (`"content-type";sf`) and `@query-param` are not supported, and a request
 * has no `@status`.
 *
 * @param message The request: a `Request`, or its method, URL and fields.
 * @param input The covered components and parameters; `value` is used as the
 *   last line when given (as `parseSignatureInput()` gives it).
 */
export function signatureBase(
  message: SignedMessage,
  input: SignatureInput,
): string {
  const value = input.value ?? serializeSignatureInput(input);
  const base = buildBase(message, input.components, value);
  if (typeof base !== "string") throw new Error(base.problem);
  return base;
}
