/**
 * `bun run cards`: draws the preview picture of each package, and the site's
 * icons, into `public/`. Run it when a package gets its first page, and after
 * a change to `public/favicon.svg`.
 */
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { SITE, sections } from "../src/sections";
import { openChrome } from "./chrome";

const folder = join(import.meta.dir, "../public");

/**
 * The site's look: indigo, the mark and its name, the headline, the line
 * under it and the address in cyan. Centred, so a square crop (WhatsApp's)
 * keeps every word: the text stays inside the middle 640 pixels.
 */
const style = `
@font-face { font-family: Bricolage; src: url(/fonts/bricolage-grotesque-latin.woff2); font-weight: 200 800; }
body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #1b1e63; color: #f2f3ff; font: 400 30px/1.3 Bricolage; }
main { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 26px; text-align: center; }
header { display: flex; align-items: center; gap: 18px; font-size: 44px; font-weight: 800; letter-spacing: -0.035em; line-height: 1; }
header svg { width: 46px; height: 46px; }
h1 { width: 640px; margin: 8px 0 0; font-size: 84px; font-weight: 800; line-height: 1; letter-spacing: -0.045em; text-wrap: balance; }
p { width: 640px; margin: 0; text-wrap: balance; }
.job { color: #c3c7f0; }
.host { color: #2ec5e8; font-weight: 700; }
.shape { position: absolute; top: -40px; right: -330px; width: 720px; height: 720px; opacity: 0.14; transform: scaleX(-1); }`;

/** The bowl of the "b", in cyan. */
const BOWL = "M23 26H34a10 10 0 0 1 0 20H23";

/** The mark without its tile: the white stem and the cyan bowl, on the card's own indigo. */
const Glyph = () => (
  <svg viewBox="10 10 44 44">
    <path
      d={BOWL}
      fill="none"
      stroke="#2ec5e8"
      strokeWidth="8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <rect
      x="15"
      y="14"
      width="8"
      height="36"
      rx="2"
      fill="#fff"
    />
  </svg>
);

/** Each picture: its headline, the line under it, and its file (`cards/<file>.png`: a section's address, or the site's name). */
const cards = [
  {
    headline: "Everything your Bun server needs",
    line: "Typed packages for building servers with Bun",
    file: SITE.name as string,
  },
  ...sections
    .filter(({ menu }) => menu.length > 0)
    .map((section) => ({
      headline: section.job,
      line: section.package,
      file: section.slug,
    })),
];

/** The icons, each drawn from `favicon.svg`: a square one fills its square, for the systems that round it. */
const icons = [
  { name: "apple-touch-icon.png", size: 180, square: true },
  { name: "icon-192.png", size: 192, square: true },
  { name: "icon-512.png", size: 512, square: true },
  { name: "favicon-32.png", size: 32, square: false },
];
const mark = await Bun.file(join(folder, "favicon.svg")).text();

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    const card = cards.find((one) => pathname === `/${one.file}`);
    const icon = icons.find((one) => pathname === `/icon/${one.name}`);
    if (icon)
      return new Response(
        `<meta name="viewport" content="width=${icon.size}"><style>body{margin:0}svg{display:block;width:${icon.size}px;height:${icon.size}px}</style>${
          icon.square ? mark.replace('rx="16"', 'rx="0"') : mark
        }`,
        { headers: { "content-type": "text/html" } },
      );
    if (pathname === "/favicon.ico") return new Response(null, { status: 404 });
    if (!card) return new Response(Bun.file(join(folder, pathname)));
    const html = renderToStaticMarkup(
      <html>
        <meta charSet="utf-8" />
        <style>{style}</style>
        <main>
          <svg
            className="shape"
            viewBox="0 0 64 64"
          >
            <path
              d={BOWL}
              fill="none"
              stroke="#2ec5e8"
              strokeWidth="8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <header>
            <Glyph />
            {SITE.name}
          </header>
          <h1>{card.headline}</h1>
          <p className="job">{card.line}</p>
          <p className="host">{new URL(SITE.url).host}</p>
        </main>
      </html>,
    );
    return new Response(`<!doctype html>${html}`, {
      headers: { "content-type": "text/html" },
    });
  },
});

/**
 * Photographs one page, from its top left corner. A transparent ground keeps
 * an icon's rounded corners clear. Chrome hangs on a window as small as 32
 * pixels, so a small picture is taken from a larger window.
 */
async function photograph(path: string, width: number, height: number) {
  const view = await openChrome(Math.max(width, 200), Math.max(height, 200));
  await view.cdp("Emulation.setDefaultBackgroundColorOverride", {
    color: { r: 0, g: 0, b: 0, a: 0 },
  });
  await view.navigate(`${server.url}${path}`);
  await view.evaluate("document.fonts.ready.then(() => 0)");
  const picture = await view.cdp<{ data: string }>("Page.captureScreenshot", {
    format: "png",
    clip: { x: 0, y: 0, width, height, scale: 1 },
  });
  view.close();
  return Uint8Array.fromBase64(picture.data);
}

/** A one-picture `.ico` holding a PNG, as every browser since 2007 reads it. */
function ico(png: Uint8Array<ArrayBuffer>, size: number) {
  const head = new DataView(new ArrayBuffer(22));
  head.setUint16(2, 1, true);
  head.setUint16(4, 1, true);
  head.setUint8(6, size);
  head.setUint8(7, size);
  head.setUint16(10, 1, true);
  head.setUint16(12, 32, true);
  head.setUint32(14, png.length, true);
  head.setUint32(18, 22, true);
  return new Blob([head.buffer, png]);
}

for (const card of cards) {
  const name = `cards/${card.file}.png`;
  await Bun.write(join(folder, name), await photograph(card.file, 1200, 630));
  console.log(`public/${name}`);
}
for (const icon of icons) {
  const png = await photograph(`icon/${icon.name}`, icon.size, icon.size);
  if (icon.name === "favicon-32.png") {
    await Bun.write(join(folder, "favicon.ico"), ico(png, icon.size));
    console.log("public/favicon.ico");
  } else {
    await Bun.write(join(folder, icon.name), png);
    console.log(`public/${icon.name}`);
  }
}
await server.stop(true);
