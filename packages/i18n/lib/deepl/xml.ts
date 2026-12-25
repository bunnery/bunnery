/**
 * An ICU message as the XML DeepL translates with its tags kept, and back.
 * The text is translated; everything else becomes an element holding only an
 * index into a table the adapter keeps, so DeepL sees no ICU syntax:
 *
 * - an argument, a number, a date, a time and `#` become `<x i="N"/>`;
 * - a tag becomes `<t i="N">…</t>`;
 * - a plural, an ordinal or a select becomes `<s i="N">`, each branch a
 *   `<c i="M">…</c>` inside it.
 *
 * A plural is given every category the target language uses for a whole
 * number below 200, each missing one written from `other`, so the answer
 * can carry them. Browser-safe and pure; nothing runs at load.
 */
import type { MessagePart } from "../core/parse";
import { categoriesOf } from "../core/check";
import { PART, parseMessage, printMessage } from "../core/parse";

/** What an element's index stands for. */
type Slot =
  | { readonly kind: "part"; readonly part: MessagePart }
  | { readonly kind: "tag"; readonly name: string }
  | { readonly kind: "choice"; readonly part: MessagePart }
  | { readonly kind: "branch"; readonly selector: string };

/** A message written as XML, and the table its indexes point into. */
export interface Encoded {
  /** The XML DeepL translates. */
  readonly xml: string;
  /** What each index stands for. */
  readonly slots: readonly Slot[];
}

/** `text` with the characters XML gives meaning escaped. */
function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** A message's branches with every category `lang` uses, those it lacks written from `other`. */
function withCategories(
  part: MessagePart,
  lang: string,
): ReadonlyMap<string, readonly MessagePart[]> {
  if (part.kind === PART.select) return part.branches!;
  const branches = new Map(part.branches!);
  const other = branches.get("other")!;
  for (const category of categoriesOf(lang, part.kind === PART.selectordinal)) {
    if (!branches.has(category)) branches.set(category, other);
  }
  return branches;
}

/**
 * `english` as DeepL's XML, for a translation into `lang`.
 *
 * @throws A `SyntaxError` when the English does not parse.
 */
export function encodeMessage(english: string, lang: string): Encoded {
  const slots: Slot[] = [];
  const add = (slot: Slot): number => slots.push(slot) - 1;
  const write = (parts: readonly MessagePart[]): string => {
    let out = "";
    for (const part of parts) {
      switch (part.kind) {
        case PART.text:
          out += escapeXml(part.text);
          break;
        case PART.tag:
          out += `<t i="${add({ kind: "tag", name: part.text })}">${write(part.children!)}</t>`;
          break;
        case PART.plural:
        case PART.selectordinal:
        case PART.select: {
          out += `<s i="${add({ kind: "choice", part })}">`;
          for (const [selector, branch] of withCategories(part, lang)) {
            out += `<c i="${add({ kind: "branch", selector })}">${write(branch)}</c>`;
          }
          out += "</s>";
          break;
        }
        default:
          out += `<x i="${add({ kind: "part", part })}"/>`;
      }
    }
    return out;
  };
  return { xml: write(parseMessage(english)), slots };
}

/** The entities DeepL may write back, and what they stand for. */
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** One piece of DeepL's answer: text, or an element's start, end or whole. */
type Token =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "open" | "close" | "empty";
      readonly name: string;
      readonly index: number;
    };

/** DeepL's answer as tokens. @throws An `Error` for markup this format does not write. */
function tokens(xml: string): Token[] {
  const out: Token[] = [];
  const element = /<(\/?)([xtsc])(?:\s+i="(\d+)")?\s*(\/?)>/gy;
  let text = "";
  let at = 0;
  const flush = (): void => {
    if (text !== "") out.push({ type: "text", text });
    text = "";
  };
  while (at < xml.length) {
    const char = xml[at]!;
    if (char === "<") {
      element.lastIndex = at;
      const match = element.exec(xml);
      if (match === null) throw new Error("unknown markup");
      flush();
      const index = match[3];
      out.push({
        type: match[1] === "/" ? "close" : match[4] === "/" ? "empty" : "open",
        name: match[2]!,
        index: index === undefined ? -1 : Number(index),
      });
      at = element.lastIndex;
    } else if (char === "&") {
      const end = xml.indexOf(";", at);
      const name = end === -1 ? "" : xml.slice(at + 1, end);
      const numeric = /^#(x[\da-f]+|\d+)$/i.exec(name);
      if (numeric !== null) {
        const value = numeric[1]!;
        text += String.fromCodePoint(
          value[0] === "x" || value[0] === "X"
            ? Number.parseInt(value.slice(1), 16)
            : Number(value),
        );
      } else if (name in ENTITIES) {
        text += ENTITIES[name];
      } else {
        throw new Error("unknown entity");
      }
      at = end + 1;
    } else {
      text += char;
      at++;
    }
  }
  flush();
  return out;
}

/** A text part. */
function textPart(text: string): MessagePart {
  return { kind: PART.text, text, style: "", branches: null, children: null };
}

/**
 * DeepL's answer, `xml`, back as an ICU message, with the table `encoded`
 * made.
 *
 * @throws An `Error` when the answer's markup is not what was sent: an
 *   unknown element, entity or index, or elements out of order.
 */
export function decodeMessage(xml: string, encoded: Encoded): string {
  const list = tokens(xml);
  let at = 0;
  const slot = (token: Token): Slot => {
    const found =
      token.type === "text" ? undefined : encoded.slots[token.index];
    if (found === undefined) throw new Error("an unknown index");
    return found;
  };
  const read = (until: string | undefined): MessagePart[] => {
    const parts: MessagePart[] = [];
    while (at < list.length) {
      const token = list[at++]!;
      if (token.type === "text") {
        parts.push(textPart(token.text));
        continue;
      }
      if (token.type === "close") {
        if (token.name !== until) throw new Error("elements out of order");
        return parts;
      }
      const found = slot(token);
      if (token.name === "x" && found.kind === "part") {
        if (token.type === "open") {
          const next = list[at];
          if (next?.type !== "close" || next.name !== "x") {
            throw new Error("an argument with text inside");
          }
          at++;
        }
        parts.push(found.part);
      } else if (
        token.name === "t" &&
        found.kind === "tag" &&
        token.type === "open"
      ) {
        parts.push({
          kind: PART.tag,
          text: found.name,
          style: "",
          branches: null,
          children: read("t"),
        });
      } else if (
        token.name === "s" &&
        found.kind === "choice" &&
        token.type === "open"
      ) {
        const branches = new Map<string, readonly MessagePart[]>();
        while (at < list.length && list[at]!.type !== "close") {
          const next = list[at++]!;
          if (next.type === "text" && next.text.trim() === "") continue;
          const branch =
            next.type === "open" && next.name === "c" ? slot(next) : undefined;
          if (branch?.kind !== "branch") {
            throw new Error("a choice with something other than branches");
          }
          branches.set(branch.selector, read("c"));
        }
        const end = list[at++];
        if (end?.type !== "close" || end.name !== "s") {
          throw new Error("elements out of order");
        }
        parts.push({ ...found.part, branches });
      } else {
        throw new Error("elements out of order");
      }
    }
    if (until !== undefined) throw new Error("an element left open");
    return parts;
  };
  return printMessage(read(undefined));
}
