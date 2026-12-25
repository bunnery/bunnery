/**
 * Page-side checks of the languages e2e, run with `view.evaluate`: what a
 * pseudo-locale page shows that is not the UI's translated text, what is
 * clipped, which side the frame's parts are on in a right-to-left page, and
 * how a field's text is aligned.
 */

/**
 * The visible text of `root` that carries no `en-XA` mark (`⟦…⟧`), so was
 * not drawn from a message: every text node with a letter, outside data
 * (code, a JSON view, a table's body cells, a field's own value), outside
 * text marked as another language (`lang`, the API's words with
 * `data-untranslated`), and outside the language picker's names, each
 * language's own. A rich message splits into several nodes, so a node
 * counts as marked when the block it sits in (its nearest ancestor that is
 * not inline) holds a mark.
 */
export function unmarkedText(root: string): string {
  return `(() => {
  const root = ${root};
  if (!root) return ["no root: " + ${JSON.stringify(root)}];
  const skip = "code, pre, kbd, samp, script, style, textarea, input, .json-view, .json-editor, tbody td, [data-untranslated], .locale-picker, [hidden], [aria-hidden=true], .visually-hidden svg";
  const lang = (root.closest("[lang]") ?? document.documentElement).getAttribute("lang");
  const out = new Set();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent.trim();
    if (!/\\p{L}/u.test(text)) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest(skip)) continue;
    const marked = parent.closest("[lang]");
    if (marked && marked.getAttribute("lang") !== lang) continue;
    const style = getComputedStyle(parent);
    if (style.display === "none" || style.visibility === "hidden") continue;
    if (parent.getClientRects().length === 0) continue;
    let ok = text.includes("⟦") || text.includes("⟧");
    if (!ok) {
      let block = parent;
      while (block.parentElement && getComputedStyle(block).display.startsWith("inline")) block = block.parentElement;
      ok = block.textContent.includes("⟦");
    }
    if (!ok) out.add(text.slice(0, 80));
  }
  return [...out];
})()`;
}

/**
 * Text elements whose text is cut off: `overflow` hidden or clipped, wider
 * content than box, and no ellipsis meant (`text-overflow: ellipsis` is a
 * deliberate cut, with the whole text in a title or beside it).
 */
export const CLIPPED = `(() => {
  const out = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.children.length > 0 || !/\\p{L}/u.test(el.textContent)) continue;
    const style = getComputedStyle(el);
    if (style.overflowX !== "hidden" && style.overflowX !== "clip") continue;
    if (style.textOverflow === "ellipsis") continue;
    if (el.getClientRects().length === 0) continue;
    if (el.scrollWidth > el.clientWidth + 1) out.push(el.tagName.toLowerCase() + "." + el.className + ": " + el.textContent.trim().slice(0, 60));
  }
  return out;
})()`;

/** The page's direction facts: `<html>`'s `lang` and `dir`, sideways scroll, and the nav and main boxes when drawn. */
export const DIRECTION = `(() => {
  const box = (selector) => {
    const el = document.querySelector(selector);
    if (!el || el.getClientRects().length === 0) return null;
    const rect = el.getBoundingClientRect();
    return { left: Math.round(rect.left), right: Math.round(rect.right) };
  };
  return {
    lang: document.documentElement.lang,
    dir: document.documentElement.dir,
    sideways: document.scrollingElement.scrollWidth > window.innerWidth + 1,
    nav: box(".app-nav"),
    main: box(".app-main"),
  };
})()`;

/**
 * Each visible text field's computed `text-align` and the element's
 * direction: in a right-to-left page a field's text starts on the right.
 */
export const FIELD_ALIGN = `(() => [...document.querySelectorAll("input[type=text], input[type=search], input:not([type]), textarea")]
  .filter((el) => el.getClientRects().length > 0)
  .map((el) => ({ align: getComputedStyle(el).textAlign, dir: getComputedStyle(el).direction })))()`;

/**
 * The mirroring of the frame's icons: `data-mirror` icons flipped in a
 * right-to-left page (a negative x `scale`, or a transform with one), and
 * the others not.
 */
export const ICONS = `(() => {
  const flipped = (el) => {
    const style = getComputedStyle(el);
    if (style.scale && style.scale !== "none" && parseFloat(style.scale) < 0) return true;
    if (!style.transform || style.transform === "none") return false;
    return new DOMMatrixReadOnly(style.transform).a < 0;
  };
  const shown = (el) => el.getClientRects().length > 0;
  const mirror = [...document.querySelectorAll("[data-mirror]")].filter(shown);
  const others = [...document.querySelectorAll("svg")].filter((el) => shown(el) && !el.closest("[data-mirror]"));
  return { mirror: mirror.map(flipped), others: others.map(flipped) };
})()`;

/** Resolves `true` once `selector` exists, `false` after `ms`. */
export function waitForSelector(selector: string, ms = 20_000): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const check = () => {
      if (document.querySelector(${JSON.stringify(selector)})) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(check, 50);
    };
    check();
  })`;
}

/** Resolves `true` once `script` (an expression) is truthy, `false` after `ms`. */
export function waitUntil(script: string, ms = 20_000): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const check = () => {
      let ok = false;
      try { ok = Boolean(${script}); } catch {}
      if (ok) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(check, 50);
    };
    check();
  })`;
}
