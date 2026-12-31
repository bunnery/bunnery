/**
 * What a Redis command or Lua script answers, as Bun's client hands it back:
 * a bulk or simple string, an integer, a nil, a boolean or a double on RESP3,
 * an array of replies, or a map of them.
 */
export type RedisReply =
  string | number | bigint | boolean | null | RedisReply[] | RedisReplyMap;

/** A RESP3 map reply, by field. */
export interface RedisReplyMap {
  [field: string]: RedisReply;
}

/**
 * Reads what Bun's client answered as a {@link RedisReply}, checking every
 * member. An `undefined` reads as nil; anything that is not a reply (a
 * function, a symbol) is refused with a `TypeError`. The walk is one `typeof`
 * per member, against a round trip to the server.
 */
export function readReply(value: unknown): RedisReply {
  if (value === undefined || value === null) {
    return null;
  }
  switch (typeof value) {
    case "string":
    case "number":
    case "bigint":
    case "boolean":
      return value;
    case "object":
      break;
    default:
      throw new TypeError(`not a Redis reply: a ${typeof value}`);
  }
  if (Array.isArray(value)) {
    return value.map(readReply);
  }
  const map: RedisReplyMap = {};
  for (const [field, member] of Object.entries(value)) {
    map[field] = readReply(member);
  }
  return map;
}

/** A reply as an array of replies: an array as it is, anything else empty. */
export function replyList(reply: RedisReply | undefined): RedisReply[] {
  return Array.isArray(reply) ? reply : [];
}

/**
 * A reply as text: a string as it is, a number or boolean in its decimal or
 * `true`/`false` spelling, and nil, an array or a map as `null`.
 */
export function replyText(reply: RedisReply | undefined): string | null {
  switch (typeof reply) {
    case "string":
      return reply;
    case "number":
    case "bigint":
    case "boolean":
      return String(reply);
    default:
      return null;
  }
}
