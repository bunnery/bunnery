import { Children, type ReactElement, type ReactNode } from "react";
export interface PageData { title: string; navTitle: string; description: string; url: string; site: string; toc: { id: string; text: string }[]; nav: { url: string; title: string }[]; assets: { js: string; css: string }; html: string; modified: string }

/** A code block with its file name; "You should see" blocks are the result of the one above. */
function Code({ html, title, lang }: { html: string; title: string; lang: string }) {
  const result = title === "You should see";
  return (
    <figure className={result ? "code result" : "code"}>
      <figcaption>
        <span>{title || lang}</span>
        {!result && <button type="button" className="copy" hidden>Copy</button>}
      </figcaption>
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </figure>
  );
}
/** Laid out twice, at build time: one for a phone, one for a wide screen. */
const Diagram = ({ wide, narrow }: { wide: string; narrow: string }) => <><div className="diagram wide" dangerouslySetInnerHTML={{ __html: wide }} /><div className="diagram narrow" dangerouslySetInnerHTML={{ __html: narrow }} /></>;
interface TabProps { title: string; children?: ReactNode }
const Tab = ({ title, children }: TabProps) => <section className="tab" data-title={title}><h3 className="tab-title">{title}</h3>{children}</section>;
/** Every panel is in the HTML; the script turns them into real tabs. */
const Tabs = ({ children }: { children?: ReactNode }) => (
  <div className="tabs">
    <div className="tablist" role="tablist" aria-label="Framework">
      {Children.toArray(children).filter((c): c is ReactElement<TabProps> => typeof c === "object" && "props" in c && (c as ReactElement<TabProps>).props.title !== undefined).map((c, i) => <button key={c.props.title} type="button" role="tab" aria-selected={i === 0} tabIndex={i === 0 ? 0 : -1}>{c.props.title}</button>)}
    </div>
    {children}
  </div>
);
export const components = { Code, Diagram, Tab, Tabs, table: (p: object) => <div className="table"><table {...p} /></div> };

export function Page(p: PageData) {
  const url = p.site + p.url;
  const crumbs = [["bun-node", "/"], ["bun-security", "/security/"], [p.navTitle, p.url]];
  const ld = [
    { "@context": "https://schema.org", "@type": "TechArticle", headline: p.title, description: p.description, url, dateModified: p.modified, author: { "@type": "Person", name: "Okafor Obinna" }, image: `${p.site}/og/security.png` },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: crumbs.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: p.site + path })) },
  ];
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${p.title} | bun-security`}</title>
        <meta name="description" content={p.description} />
        <link rel="canonical" href={url} />
        <link rel="alternate" type="text/markdown" href={`${p.url.slice(0, -1)}.md`} />
        <meta property="og:type" content="article" />
        <meta property="og:title" content={p.title} />
        <meta property="og:description" content={p.description} />
        <meta property="og:url" content={url} />
        <meta property="og:image" content={`${p.site}/og/security.png`} />
        <meta name="twitter:card" content="summary_large_image" />
        <link rel="stylesheet" href={p.assets.css} />
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js');try{var t=localStorage.theme;if(t)document.documentElement.dataset.theme=t}catch(e){}" }} />
        <script type="module" src={p.assets.js} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replaceAll("<", "\\u003c") }} />
      </head>
      <body>
        <a className="skip" href="#main">Skip to the page</a>
        <header className="top">
          <a className="brand" href="/">bun-node</a>
          <button type="button" id="search" hidden>Search</button>
          <button type="button" id="theme" hidden>Dark</button>
        </header>
        <div className="frame">
          <nav aria-label="bun-security" className="side">
            <details open><summary>bun-security</summary>
              <ul>{p.nav.map((n) => <li key={n.url}><a href={n.url} aria-current={n.url === p.url ? "page" : undefined}>{n.title}</a></li>)}</ul>
            </details>
          </nav>
          <main id="main" data-pagefind-body="">
            <nav aria-label="Breadcrumb" className="crumbs" data-pagefind-ignore=""><ol>{crumbs.slice(0, -1).map(([n, h]) => <li key={h}><a href={h}>{n}</a></li>)}</ol></nav>
            <h1>{p.title}</h1>
            <div className="prose" dangerouslySetInnerHTML={{ __html: p.html }} />
            <footer className="foot">Describes bun-security 3.4. Checked on <time dateTime={p.modified}>{p.modified}</time>.</footer>
          </main>
          <nav aria-label="On this page" className="toc"><p>On this page</p><ul>{p.toc.map((t) => <li key={t.id}><a href={`#${t.id}`}>{t.text}</a></li>)}</ul></nav>
        </div>
        <dialog id="find" aria-label="Search"><label>Search the docs<input type="search" placeholder="rate limit a login" autoComplete="off" /></label><ul /></dialog>
      </body>
    </html>
  );
}
