/**
 * `bun run cards`: draws the preview picture of each package, and the phone icon,
 * into `public/`. Run it when a package gets its first page.
 */
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { SITE, packageName, sections } from "../src/sections";
import { openChrome } from "./chrome";

const folder = join(import.meta.dir, "../public");
/** The site's look: a citron block with the name, and the command that proves it worked. */
const style = `
@font-face { font-family: Atkinson; src: url(/fonts/atkinson.woff2); font-weight: 200 800; }
@font-face { font-family: Mono; src: url(/fonts/atkinson-mono.woff2); font-weight: 200 800; }
body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #fff; color: #16162e; font: 500 40px/1.3 Atkinson; }
main { position: absolute; inset: 28px; border-radius: 44px; background: #d4f04c; padding: 64px 72px; }
h1 { margin: 0 0 18px -4px; font: 800 104px/0.9 Atkinson; letter-spacing: -0.045em; }
p { width: 600px; margin: 0; text-wrap: balance; }
footer { position: absolute; left: 72px; bottom: 56px; display: flex; align-items: center; gap: 16px; font-weight: 800; font-size: 34px; letter-spacing: -0.03em; }
footer svg { width: 44px; }
pre { position: absolute; right: 56px; bottom: 56px; width: 540px; margin: 0; padding: 26px 30px; border-radius: 24px; background: #1a1c33; color: #aeb0d6; font: 400 23px/1.6 Mono; }
pre b { color: #ececff; } pre i { font-style: normal; color: #d4f04c; }`;

/** The mark, drawn the way the site draws it. */
const Mark = () => (
  <svg viewBox="0 0 48 48">
    <rect
      width="48"
      height="48"
      rx="13"
      fill="#16162e"
    />
    <path
      d="m13 15 9 9-9 9M25 33h10"
      fill="none"
      stroke="#d4f04c"
      strokeWidth="4.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Each card: its file's name, the name it shows, and the job it names. */
const cards: { key: string; title: string; job: string }[] = [
  {
    key: SITE.name,
    title: SITE.name,
    job: "Build a server with Bun, one step at a time",
  },
  ...sections
    .filter(({ menu }) => menu.length > 0)
    .map((section) => ({
      key: section.slug,
      title: packageName(section),
      job: section.job,
    })),
];
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    const card = cards.find((one) => pathname === `/${one.key}`);
    if (pathname === "/")
      return new Response(
        `<meta name="viewport" content="width=180"><body style="margin:0"><img src="/icon.svg" width="180" height="180">`,
        { headers: { "content-type": "text/html" } },
      );
    if (pathname === "/favicon.ico") return new Response(null, { status: 404 });
    if (!card) return new Response(Bun.file(join(folder, pathname)));
    const html = renderToStaticMarkup(
      <html>
        <meta charSet="utf-8" />
        <style>{style}</style>
        <main>
          <h1>{card.title}</h1>
          <p>{card.job}</p>
          <footer>
            <Mark />
            {new URL(SITE.url).host}
          </footer>
          <pre>
            <i>$ </i>
            <b>bun server.ts</b>
            {"\n"}
            <i>✓ </i>You should see{"\n"}Listening on http://localhost:3000/
          </pre>
        </main>
      </html>,
    );
    return new Response(`<!doctype html>${html}`, {
      headers: { "content-type": "text/html" },
    });
  },
});
/** Photographs one page into `public/`. */
async function photograph(
  path: string,
  name: string,
  width: number,
  height: number,
) {
  const view = await openChrome(width, height);
  await view.navigate(`${server.url}${path}`);
  await view.evaluate("document.fonts.ready.then(() => 0)");
  const picture = await view.cdp<{ data: string }>("Page.captureScreenshot", {
    format: "png",
  });
  await Bun.write(join(folder, name), Uint8Array.fromBase64(picture.data));
  view.close();
  console.log(`public/${name}`);
}
for (const card of cards)
  await photograph(card.key, `cards/${card.key}.png`, 1200, 630);
await photograph("", "icon.png", 180, 180);
await server.stop(true);
