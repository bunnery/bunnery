/** The frame around every page: head, header, menus and footer. */
import type { ReactNode } from "react";
import { Fragment } from "react";
import type { Heading } from "./markdown";
import type { PerformanceResults, Scenario } from "./performance";
import { PERFORMANCE, PERFORMANCE_AFTER } from "./performance";
import type { Section } from "./sections";
import { AREAS, SITE, packageFolder, packageName, sections } from "./sections";

/** Everything the frame needs to know about a page. */
export interface Page {
  /** Its address: starts and ends with `/`. */
  url: string;
  title: string;
  /** The `h1`, when it is not the title. */
  heading?: string;
  /** Its name in the menu. */
  navTitle: string;
  description: string;
  /** The last change to the page or the code it quotes, `YYYY-MM-DD`. */
  modified: string;
  /** The day the page was first committed, `YYYY-MM-DD`. Only a written page has one. */
  published?: string;
  /** Other pages to read, by address, from its `related:` list. */
  related?: string[];
  section?: Section;
  /** The text, rendered. A page without any lists its section's pages instead. */
  html: string;
  headings: Heading[];
  /** Its source, for "Edit this page". */
  source?: string;
  /** The address of its Markdown copy, such as `/common/routing.md`. Pages made by the build have none. */
  markdown?: string;
}

/** What every page of one build shares. */
export interface Build {
  pages: ReadonlyMap<string, Page>;
  /** The built style sheet, the script every page has, and the one that search adds. */
  assets: { css: string; js: string; search: string };
  /** Whether search engines may list the pages. */
  production: boolean;
  /** A package's version, such as `3.4`. */
  version: (name: string) => string;
  /** The oldest Bun every package runs on, such as `1.4.2`. */
  bun: string;
}

/** The address of the search page. */
export const SEARCH = "/search/";

/** The id of the site's menu, which its toggle opens. */
export const MENU = "site-menu";

const THEME = `document.documentElement.className="js";try{let t=localStorage.theme;if(t)document.documentElement.dataset.theme=t}catch{}`;

/** A section's pages, in the order of its menu. */
export const pagesOf = (section: Section, build: Build) =>
  section.menu.map(({ title, pages }) => ({
    title,
    pages: pages.map((name) => {
      const page = build.pages.get(`/${section.slug}/${name}/`);
      if (!page)
        throw new Error(
          `The menu of ${section.package} names "${name}", which has no page in content/${section.slug}/`,
        );
      return page;
    }),
  }));

const crumbsOf = (page: Page): [name: string, url: string][] => [
  [SITE.name, "/"],
  ...(page.section
    ? [[page.section.package, `/${page.section.slug}/`] as [string, string]]
    : []),
  ...((page.section && page.url !== `/${page.section.slug}/`) ||
  (!page.section && page.url !== "/")
    ? [[page.navTitle, page.url] as [string, string]]
    : []),
];

/** A written page in a section, not a list of pages. */
const isArticle = (page: Page) =>
  page.section !== undefined && page.html !== "";

/** The page's preview picture: its section's, by the section's address, or the site's. */
const cardOf = (page: Page) =>
  `${SITE.url}/cards/${page.section?.slug ?? SITE.name}.png`;

/** The id search engines know the whole site by. */
const WEBSITE_ID = `${SITE.url}/#website`;

/** The id of a package, as the thing its section's pages are about. */
const packageId = (section: Section) => `${SITE.url}/${section.slug}/#package`;

/** How hard a page is: a first step, or a reference to look things up in. */
const levelOf = (page: Page) =>
  /\/(?:quick-start|course\/[^/]+)\/$/.test(page.url)
    ? "Beginner"
    : page.url.includes("/reference/")
      ? "Expert"
      : undefined;

/** A section's pages as a list, in its menu's order, for its own page. */
const guidesList = (section: Section, build: Build) => ({
  "@type": "ItemList",
  "@id": `${SITE.url}/${section.slug}/#guides`,
  name: `Guides to ${section.package}`,
  itemListElement: pagesOf(section, build)
    .flatMap((group) => group.pages)
    .map((one, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: SITE.url + one.url,
      name: one.title,
    })),
});

/** What the page is, for search engines. */
function facts(page: Page, build: Build): object[] {
  const url = SITE.url + page.url;
  if (!page.section && page.url === "/")
    return [
      {
        "@type": "WebSite",
        "@id": WEBSITE_ID,
        name: SITE.name,
        url,
        description: page.description,
      },
    ];
  const article = isArticle(page);
  const { section } = page;
  const own = section && page.url === `/${section.slug}/`;
  const level = levelOf(page);
  return [
    {
      "@type": article
        ? ["TechArticle", "Article"]
        : section
          ? "CollectionPage"
          : "WebPage",
      ...(article
        ? {
            headline: page.title,
            ...(page.published && { datePublished: page.published }),
            dateModified: page.modified,
            image: [cardOf(page)],
            ...(level && { proficiencyLevel: level }),
            dependencies: `Bun ${build.bun} or later`,
          }
        : { name: page.title }),
      description: page.description,
      url,
      author: { "@type": "Person", name: SITE.author, url: SITE.repo },
      isPartOf: { "@id": WEBSITE_ID },
      ...(section && { about: { "@id": packageId(section) } }),
      ...(own && !article && { mainEntity: { "@id": `${url}#guides` } }),
    },
    {
      "@type": "WebSite",
      "@id": WEBSITE_ID,
      name: SITE.name,
      url: `${SITE.url}/`,
    },
    ...(section
      ? [
          {
            "@type": "SoftwareSourceCode",
            "@id": packageId(section),
            name: section.package,
            description: section.about,
            codeRepository: `${SITE.repo}/tree/develop/${packageFolder(section)}`,
            programmingLanguage: "TypeScript",
            runtimePlatform: "Bun",
            url: `https://www.npmjs.com/package/${section.package}`,
          },
        ]
      : []),
    ...(own ? [guidesList(section, build)] : []),
    {
      "@type": "BreadcrumbList",
      itemListElement: crumbsOf(page).map(([name, path], index) => ({
        "@type": "ListItem",
        position: index + 1,
        name,
        item: SITE.url + path,
      })),
    },
  ];
}

const icons = {
  search: (
    <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm5 11.5L20 20" />
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  theme: (
    <>
      <circle
        cx="12"
        cy="12"
        r="8"
      />
      <path
        d="M12 4a8 8 0 0 1 0 16Z"
        fill="currentColor"
      />
    </>
  ),
};
const Icon = ({ name }: { name: keyof typeof icons }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="icon"
  >
    {icons[name]}
  </svg>
);

/** The bowl of the mark's "b": kingsleyweb.org's bracket, bent round. */
export const BOWL = "M23 26H34a10 10 0 0 1 0 20H23";

/** The site's mark, as `public/favicon.svg` draws it: a lowercase b on an indigo tile. */
const Mark = () => (
  <svg
    viewBox="0 0 64 64"
    aria-hidden="true"
    className="mark"
  >
    <rect
      className="mark-tile"
      width="64"
      height="64"
      rx="16"
    />
    <path
      className="mark-bowl"
      d={BOWL}
    />
    <rect
      className="mark-stem"
      x="15"
      y="14"
      width="8"
      height="36"
      rx="2"
    />
  </svg>
);

function Head({
  page,
  build,
  missing,
}: {
  page: Page;
  build: Build;
  missing: boolean;
}) {
  const url = SITE.url + page.url;
  // The site's name ends every title that does not already name it (the home
  // page's and a section's start with it, and many guides name @bunnery/<x>).
  const title = page.title.includes(SITE.name)
    ? page.title
    : `${page.title} | ${SITE.name}`;
  return (
    <head>
      <meta charSet="utf-8" />
      <meta
        name="viewport"
        content="width=device-width, initial-scale=1"
      />
      <title>{title}</title>
      <meta
        name="description"
        content={page.description}
      />
      {(missing || !build.production) && (
        <meta
          name="robots"
          content="noindex"
        />
      )}
      {!missing && (
        <>
          <link
            rel="canonical"
            href={url}
          />
          <meta
            property="og:type"
            content={isArticle(page) ? "article" : "website"}
          />
          <meta
            property="og:site_name"
            content={SITE.name}
          />
          <meta
            property="og:title"
            content={page.title}
          />
          <meta
            property="og:description"
            content={page.description}
          />
          <meta
            property="og:url"
            content={url}
          />
          <meta
            property="og:image"
            content={cardOf(page)}
          />
          <meta
            property="og:image:width"
            content="1200"
          />
          <meta
            property="og:image:height"
            content="630"
          />
          <meta
            property="og:image:alt"
            content={
              page.section
                ? `${page.section.package} guide: ${page.title}`
                : `${SITE.name}: ${page.title}`
            }
          />
          {isArticle(page) && (
            <>
              {page.published && (
                <meta
                  property="article:published_time"
                  content={page.published}
                />
              )}
              <meta
                property="article:modified_time"
                content={page.modified}
              />
              <meta
                property="article:section"
                content={page.section!.package}
              />
            </>
          )}
          <meta
            name="twitter:card"
            content="summary_large_image"
          />
        </>
      )}
      {page.markdown && (
        <link
          rel="alternate"
          type="text/markdown"
          href={page.markdown}
        />
      )}
      <meta
        name="color-scheme"
        content="light dark"
      />
      <meta
        name="theme-color"
        content="#f6f7fc"
        media="(prefers-color-scheme: light)"
      />
      <meta
        name="theme-color"
        content="#0d1030"
        media="(prefers-color-scheme: dark)"
      />
      <link
        rel="icon"
        href="/favicon.ico"
        sizes="32x32"
      />
      <link
        rel="icon"
        href="/favicon.svg"
        type="image/svg+xml"
      />
      <link
        rel="apple-touch-icon"
        href="/apple-touch-icon.png"
      />
      <link
        rel="manifest"
        href="/site.webmanifest"
      />
      <link
        rel="preload"
        href="/fonts/bricolage-grotesque-latin.woff2"
        as="font"
        type="font/woff2"
        crossOrigin=""
      />
      <link
        rel="stylesheet"
        href={build.assets.css}
      />
      <script dangerouslySetInnerHTML={{ __html: THEME }} />
      <script
        type="module"
        src={build.assets.js}
      />
      {!missing && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@graph": facts(page, build),
            }).replaceAll("<", "\\u003c"),
          }}
        />
      )}
    </head>
  );
}

/**
 * What the header's search can find, one example at a time: each finds its
 * guide in the site's own search (`__tests__/browser.test.ts` checks). The
 * first is the placeholder without script, or with less motion asked for.
 */
export const SEARCH_HINTS = [
  "Limit login attempts",
  "Retry a failed job with backoff",
  "Call your API with a typed client",
  "Build a NestJS API on Bun",
  "Ban an IP after failed logins",
  "Schedule a job every night",
  "Encrypt whole requests",
  "Validate a body with zod",
];

/** The search field. It works as a plain form; its script loads when it gets the focus. */
const Find = ({
  build,
  id,
  label,
  hints,
}: {
  build: Build;
  id: string;
  label: string;
  /** Examples for the placeholder to show in turn; without them it stays as written. */
  hints?: readonly string[];
}) => (
  <form
    className="find"
    action={SEARCH}
    role="search"
  >
    <label htmlFor={id}>{label}</label>
    <input
      id={id}
      name="q"
      type="search"
      placeholder={hints ? `${hints[0]}…` : "limit login attempts"}
      data-hints={hints?.map((hint) => `${hint}…`).join("|")}
      autoComplete="off"
      enterKeyHint="search"
      maxLength={100}
      required
      data-search={build.assets.search}
    />
    <kbd aria-hidden="true">/</kbd>
  </form>
);

/**
 * The header. The menu's toggle comes first, on the side its drawer opens
 * from; from 60rem the menu stands beside every page and the toggle is hidden.
 */
const Header = ({ build }: { build: Build }) => (
  <header className="top">
    <button
      type="button"
      className="tool menu-toggle"
      popoverTarget={MENU}
      aria-label="Menu"
    >
      <Icon name="menu" />
    </button>
    {/* Without popover support, the menu is a page: every guide, on the search page. */}
    <a
      className="tool menu-link"
      href={SEARCH}
    >
      <Icon name="menu" />
      <span>Menu</span>
    </a>
    <a
      className="brand"
      href="/"
    >
      <Mark />
      {SITE.name}
    </a>
    <Find
      build={build}
      id="find"
      label="Search"
      hints={SEARCH_HINTS}
    />
    <a
      className="tool find-link"
      href={SEARCH}
    >
      <Icon name="search" />
      <span>Search</span>
    </a>
    <button
      type="button"
      className="tool"
      data-theme-button=""
      aria-label="Switch between light and dark"
    >
      <Icon name="theme" />
    </button>
  </header>
);

/** Where a job is explained: its section, or its README until the section has pages. */
const placeOf = (section: Section, build: Build) =>
  build.pages.has(`/${section.slug}/`)
    ? `/${section.slug}/`
    : `${SITE.repo}/tree/develop/${packageFolder(section)}#readme`;

/**
 * One entry of the site's menu. An entry with `items` holds more entries,
 * which may hold more in turn; one with only a `url` is a link.
 */
export interface MenuItem {
  /** What the entry says. */
  title: string;
  /** Where it goes. An entry with `items` has none: it opens and closes. */
  url?: string;
  /** A second, quieter line: what a package is for. */
  note?: string;
  /** The entries it holds. */
  items?: MenuItem[];
  /** Whether it is a caption over its items, which then always show, rather than a branch that opens. */
  caption?: boolean;
  /** Whether the branch starts closed on a page it does not hold, as another package's does. */
  folded?: boolean;
}

/** Whether an entry is the page, or holds it at any depth. */
const holds = (item: MenuItem, here: string): boolean =>
  item.url === here || (item.items ?? []).some((one) => holds(one, here));

/** A package's entry: its own page, then each group of its menu, or its README until it has pages. */
const packageItem = (section: Section, build: Build): MenuItem =>
  build.pages.has(`/${section.slug}/`)
    ? {
        title: section.package,
        note: section.job,
        folded: true,
        items: [
          { title: "Overview", url: `/${section.slug}/` },
          ...pagesOf(section, build).map((group) => ({
            title: group.title,
            items: group.pages.map(({ url, navTitle }) => ({
              title: navTitle,
              url,
            })),
          })),
        ],
      }
    : {
        title: section.package,
        note: `${section.job}, on GitHub`,
        url: placeOf(section, build),
      };

/** Where a site page sits in the menu: the Start page, the pages under it, then the others. */
const startRank = (url: string): number =>
  url === "/start/" ? 0 : url.startsWith("/start/") ? 1 : 2;

/**
 * Every page of the site, as one tree: the site's own pages, every package
 * under the home page's areas with its groups and pages, and the links the
 * footer has.
 */
export const siteMenu = (build: Build): MenuItem[] => [
  { title: "Home", url: "/" },
  // The site's own pages, "Which package?" first, as on the home page, then
  // the pages under it ("Start a new app"), then the rest.
  ...[...build.pages.values()]
    .filter(({ section, url }) => !section && url !== "/" && url !== SEARCH)
    .sort((a, b) => startRank(a.url) - startRank(b.url))
    .map(({ navTitle, url }) => ({ title: navTitle, url })),
  { title: "Every guide", url: SEARCH },
  ...AREAS.map((area) => ({
    title: area.title,
    caption: true,
    items: sections
      .filter((section) => section.area === area.id)
      .map((section) => packageItem(section, build)),
  })),
  {
    title: "Elsewhere",
    caption: true,
    items: [
      { title: "GitHub", url: SITE.repo },
      { title: "npm", url: "https://www.npmjs.com/org/bunnery" },
    ],
  },
];

const Title = ({ item }: { item: MenuItem }) =>
  item.note ? (
    <span className="entry">
      {item.title}
      <small>{item.note}</small>
    </span>
  ) : (
    item.title
  );

/**
 * One level of the menu, and every level under it. A branch starts open,
 * unless it is folded and does not hold the page: another package's starts
 * closed, so the menu shows the reader's own package and the others' names.
 * Every branch opens and closes from its summary, and every link is in the
 * HTML either way. The branches holding the page are marked.
 */
export const Branch = ({
  items,
  here,
}: {
  items: MenuItem[];
  here: string;
}) => (
  <ul>
    {items.map((item) => (
      <li key={item.url ?? item.title}>
        {item.caption ? (
          <>
            <span className="caption">{item.title}</span>
            <Branch
              items={item.items ?? []}
              here={here}
            />
          </>
        ) : item.items ? (
          <details open={!item.folded || holds(item, here)}>
            <summary>
              <Title item={item} />
            </summary>
            <Branch
              items={item.items}
              here={here}
            />
          </details>
        ) : (
          <a
            href={item.url}
            aria-current={item.url === here ? "page" : undefined}
          >
            <Title item={item} />
          </a>
        )}
      </li>
    ))}
  </ul>
);

/**
 * The site's one menu, written once on every page: a drawer over the page,
 * opened from the header, and on a wide screen beside every page, always open.
 */
export const SiteMenu = ({ here, build }: { here: string; build: Build }) => (
  <nav
    id={MENU}
    className="site-menu"
    popover="auto"
    aria-label="Site"
    data-pagefind-ignore=""
  >
    {/* The close button sits where the toggle was, at the drawer's left. */}
    <div className="site-menu-head">
      <button
        type="button"
        className="tool"
        popoverTarget={MENU}
        popoverTargetAction="hide"
        aria-label="Close the menu"
        autoFocus
      >
        <Icon name="close" />
      </button>
      <span>Menu</span>
    </div>
    <div className="site-menu-tree">
      <Branch
        items={siteMenu(build)}
        here={here}
      />
    </div>
  </nav>
);

const longDate = (day: string) =>
  new Date(day).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

const Footer = ({ page, build }: { page?: Page; build: Build }) => (
  <footer
    className="foot"
    data-pagefind-ignore=""
  >
    <a
      className="brand"
      href="/"
    >
      <Mark />
      {SITE.name}
    </a>
    {page?.modified && (
      <p>
        {page.section && (
          <>
            For {page.section.package} {build.version(page.section.package)}
            .{" "}
          </>
        )}
        Updated <time dateTime={page.modified}>{longDate(page.modified)}</time>.
      </p>
    )}
    <ul>
      {page?.source && (
        <li>
          <a href={`${SITE.repo}/edit/develop/${page.source}`}>
            Edit this page
          </a>
        </li>
      )}
      {page?.url !== SEARCH && (
        <li>
          <a href={SEARCH}>Every guide</a>
        </li>
      )}
      <li>
        <a href={SITE.repo}>GitHub</a>
      </li>
      <li>
        <a
          href={
            page?.section
              ? `https://www.npmjs.com/package/${packageName(page.section)}`
              : "https://www.npmjs.com/org/bunnery"
          }
        >
          npm
        </a>
      </li>
    </ul>
  </footer>
);

/** The home page's answers: every package, grouped by the kind of work it does. */
const Jobs = ({ build }: { build: Build }) => (
  <section
    className="jobs reveal"
    aria-labelledby="jobs"
  >
    <h2 id="jobs">Pick a job</h2>
    <p className="jobs-lede">
      Fourteen packages that fit together. Install the ones you need: each
      brings the packages it is built on.
    </p>
    <div className="areas">
      {AREAS.map((area) => (
        <section
          key={area.id}
          className="area"
          aria-labelledby={`area-${area.id}`}
        >
          <h3 id={`area-${area.id}`}>{area.title}</h3>
          <ul>
            {sections
              .filter((section) => section.area === area.id)
              .map((section) => (
                <li
                  key={section.slug}
                  className="card"
                >
                  <a href={placeOf(section, build)}>
                    <strong>{section.job}</strong>
                    <span>
                      {section.package}
                      {build.pages.has(`/${section.slug}/`)
                        ? ""
                        : ", on GitHub"}
                    </span>
                  </a>
                  <ul className="gives">
                    {section.gives.map((thing) => (
                      <li key={thing}>{thing}</li>
                    ))}
                  </ul>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  </section>
);

/** The shorter of two figures, as a share of the longer: how long a bar is. */
const share = (value: number, best: number, higherIsBetter: boolean) =>
  higherIsBetter ? value / best : best / value;

/** Text with its `backticked` parts, such as commands, set as code. */
export const withCode = (text: string) =>
  text
    .split("`")
    .map((piece, index) =>
      index % 2 === 1 ? <code key={index}>{piece}</code> : piece,
    );

/** One chart: a bar for each framework, as long as its share of the best figure. */
const Bars = ({ scenario }: { scenario: Scenario }) => {
  const values = scenario.results.map(({ value }) => value);
  const best = scenario.higherIsBetter
    ? Math.max(...values)
    : Math.min(...values);
  return (
    <figure className="bars">
      <figcaption>
        {scenario.name}, in {scenario.unit}
        {scenario.higherIsBetter ? " (more is better)" : " (less is better)"}
      </figcaption>
      <dl>
        {scenario.results.map((one) => (
          <div
            key={one.name}
            className={one.ours ? "ours" : undefined}
          >
            <dt>{withCode(one.name)}</dt>
            <dd>
              <span className="track">
                <span
                  className="bar"
                  style={{
                    inlineSize: `${(share(one.value, best, scenario.higherIsBetter) * 100).toFixed(1)}%`,
                  }}
                />
              </span>
              <span className="figure">
                {one.value.toLocaleString("en-GB")}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
};

/** The speed section, drawn from {@link PerformanceResults}. */
export const Performance = ({ results }: { results: PerformanceResults }) => (
  <section
    className="speed"
    aria-labelledby="speed"
  >
    <div className="part-head">
      <h2 id="speed">{results.heading}</h2>
    </div>
    <div className="prose">
      <p>{withCode(results.intro)}</p>
      {results.groups.map((group) => (
        <Fragment key={group.heading}>
          <h3>{group.heading}</h3>
          <p>{withCode(group.intro)}</p>
          {group.scenarios.map((scenario) => (
            <Bars
              key={scenario.name}
              scenario={scenario}
            />
          ))}
        </Fragment>
      ))}
      {results.limits.length > 0 && (
        <>
          <h3>Where it is slower, and what did not help</h3>
          <ul className="limits">
            {results.limits.map((limit) => (
              <li key={limit}>{withCode(limit)}</li>
            ))}
          </ul>
        </>
      )}
      <p className="method">
        Measured on {longDate(results.measured)}. {withCode(results.method)}
        {results.source && (
          <>
            {" "}
            <a href={results.source}>The benchmark&rsquo;s code</a> runs it
            again on your machine.
          </>
        )}
      </p>
    </div>
  </section>
);

/**
 * The page for an AI assistant: a button that copies its Markdown copy, and
 * a link to that copy, which is all a reader without JavaScript gets.
 */
export const PageTools = ({ page }: { page: Page }) =>
  page.markdown ? (
    <p
      className="page-tools"
      data-pagefind-ignore=""
    >
      <button
        type="button"
        data-copy-page={page.markdown}
        aria-live="polite"
      >
        Copy page as Markdown
      </button>
      <a
        href={page.markdown}
        type="text/markdown"
      >
        View as Markdown
      </a>
    </p>
  ) : null;

const FIRST_GUIDE = "/common/quick-start/";

/** The id of the home page's part that shows each package's code, in tabs: the packages follow it. */
export const SHOWCASE_ID = "see-it-in-code";

/** The id of the home page's part that is the way in, three steps in order. */
export const PATH_ID = "start-in-three-steps";

/** One part of the home page's text, from its `h2` to the next: the heading beside the words. */
const Part = ({ html }: { html: string }) => {
  const close = html.indexOf("</h2>") + "</h2>".length;
  const id = /<h2 id="([^"]+)"/.exec(html)?.[1];
  const kind = id === SHOWCASE_ID ? " showcase" : id === PATH_ID ? " path" : "";
  return (
    <section
      className={`part reveal${kind}`}
      aria-labelledby={id}
    >
      <div
        className="part-head"
        dangerouslySetInnerHTML={{ __html: html.slice(0, close) }}
      />
      <div
        className="prose"
        dangerouslySetInnerHTML={{ __html: html.slice(close) }}
      />
    </section>
  );
};

/**
 * The hero's drawing: the mark's bowl, large and faint, drawn in as the page
 * opens, as kingsleyweb.org's hero carries its bracket.
 */
const HeroArt = () => (
  <svg
    className="hero-art"
    viewBox="0 0 64 64"
    aria-hidden="true"
  >
    <path
      d={BOWL}
      pathLength={1}
    />
  </svg>
);

export const Home = ({
  page,
  build,
  speed = PERFORMANCE,
}: {
  page: Page;
  build: Build;
  /** The speed section's numbers; the site's own unless a test gives others. */
  speed?: PerformanceResults;
}) => {
  // Everything before the first heading belongs to the hero.
  const cut = page.html.indexOf("<h2");
  const [lede, ...example] = page.html.slice(0, cut).split(/(?=<figure)/);
  const parts = page.html.slice(cut).split(/(?=<h2 )/);
  // The packages follow the code that shows them, or the hero on a page without it.
  const showcase = parts.findIndex((part) =>
    part.startsWith(`<h2 id="${SHOWCASE_ID}"`),
  );
  if (
    speed &&
    !parts.some((part) => part.includes(`id="${PERFORMANCE_AFTER}"`))
  )
    throw new Error(
      `The home page has speed results but no "${PERFORMANCE_AFTER}" heading to show them after (src/performance.ts)`,
    );
  return (
    <main
      id="main"
      className="home"
    >
      <section className="hero">
        <HeroArt />
        <h1>{page.heading}</h1>
        <div className="hero-lede">
          <div dangerouslySetInnerHTML={{ __html: lede }} />
          <p className="actions">
            <a
              className="button"
              href={FIRST_GUIDE}
            >
              Build your first API
            </a>
            <a
              className="button quiet"
              href="/start/"
            >
              Which package do I need?
            </a>
          </p>
          <PageTools page={page} />
        </div>
        <div
          className="hero-code"
          dangerouslySetInnerHTML={{ __html: example.join("") }}
        />
      </section>
      {showcase === -1 && <Jobs build={build} />}
      {parts.map((html, index) => (
        <Fragment key={html.slice(0, 80)}>
          <Part html={html} />
          {index === showcase && <Jobs build={build} />}
          {speed && html.includes(`id="${PERFORMANCE_AFTER}"`) && (
            <Performance results={speed} />
          )}
        </Fragment>
      ))}
    </main>
  );
};

/** A section's own page, until someone writes one: its pages, and what each is for. */
const Contents = ({
  section,
  page,
  build,
}: {
  section: Section;
  page: Page;
  build: Build;
}) => (
  <div className="prose">
    <p>{page.description}</p>
    {pagesOf(section, build).map((group) => (
      <section key={group.title}>
        <h2>{group.title}</h2>
        <ul className="contents">
          {group.pages.map((item) => (
            <li key={item.url}>
              <a href={item.url}>{item.title}</a>
              <p>{item.description}</p>
            </li>
          ))}
        </ul>
      </section>
    ))}
  </div>
);

/** The id of a guide's "Related guides" heading. */
export const RELATED_ID = "related-guides";

/** The id of the "Used with other packages" heading on a package's own page. */
export const USED_WITH_ID = "used-with-other-packages";

/** The guides a page's `related:` list names, each with what it is for. */
const Related = ({ page, build }: { page: Page; build: Build }) =>
  page.related ? (
    <section
      className="prose related"
      aria-labelledby={RELATED_ID}
      data-pagefind-ignore=""
    >
      <h2 id={RELATED_ID}>Related guides</h2>
      <ul className="contents">
        {page.related.map((url) => {
          const other = build.pages.get(url)!;
          return (
            <li key={url}>
              <a href={url}>{other.title}</a>
              <p>{other.description}</p>
            </li>
          );
        })}
      </ul>
    </section>
  ) : null;

/** A written guide in a section: not its own page, its mistakes or its reference. */
const isGuide = (page: Page) =>
  page.source !== undefined &&
  page.section !== undefined &&
  page.url !== `/${page.section.slug}/` &&
  !/\/(?:mistakes|reference\/.*|ai-agents)\/$/.test(page.url);

/**
 * The guides of other packages that use this one: each links to one of its
 * pages, in its text or its `related:` list. By package, in the menu's order.
 */
export const usedWith = (section: Section, build: Build) => {
  const here = `/${section.slug}/`;
  return sections
    .filter((other) => other !== section)
    .map((other) => ({
      section: other,
      pages: build.pages.has(`/${other.slug}/`)
        ? pagesOf(other, build)
            .flatMap((group) => group.pages)
            .filter(
              (page) =>
                isGuide(page) &&
                (page.html.includes(`href="${here}`) ||
                  page.related?.some((url) => url.startsWith(here))),
            )
        : [],
    }))
    .filter((group) => group.pages.length > 0);
};

/** On a package's own page: where other packages' guides use it. */
const UsedWith = ({ section, build }: { section: Section; build: Build }) => {
  const groups = usedWith(section, build);
  return groups.length > 0 ? (
    <section
      className="prose used-with"
      aria-labelledby={USED_WITH_ID}
      data-pagefind-ignore=""
    >
      <h2 id={USED_WITH_ID}>Used with other packages</h2>
      <p>
        Other packages' guides that use {section.package} or point to its pages,
        by package.
      </p>
      {groups.map((group) => (
        <Fragment key={group.section.slug}>
          <h3>
            <a href={`/${group.section.slug}/`}>{group.section.package}</a>
          </h3>
          <ul>
            {group.pages.map((one) => (
              <li key={one.url}>
                <a href={one.url}>{one.title}</a>
              </li>
            ))}
          </ul>
        </Fragment>
      ))}
    </section>
  ) : null;
};

const Guide = ({ page, build }: { page: Page; build: Build }) => {
  const section = page.section!;
  return (
    <main
      id="main"
      data-pagefind-body={isArticle(page) ? "" : undefined}
    >
      <nav
        className="crumbs"
        aria-label="Breadcrumb"
        data-pagefind-ignore=""
      >
        <ol>
          {crumbsOf(page)
            .slice(0, -1)
            .map(([name, url]) => (
              <li key={url}>
                <a href={url}>{name}</a>
              </li>
            ))}
        </ol>
      </nav>
      <h1 data-pagefind-meta={`title, package:${section.package}`}>
        {page.heading ?? page.title}
      </h1>
      <PageTools page={page} />
      {page.headings.length > 1 && (
        <details
          className="toc"
          data-pagefind-ignore=""
        >
          <summary>On this page</summary>
          <nav aria-label="On this page">
            <p aria-hidden="true">On this page</p>
            <ul>
              {page.headings.map(({ id, text }) => (
                <li key={id}>
                  <a href={`#${id}`}>{text}</a>
                </li>
              ))}
            </ul>
          </nav>
        </details>
      )}
      {page.html ? (
        <div
          className="prose"
          dangerouslySetInnerHTML={{ __html: page.html }}
        />
      ) : (
        <Contents
          section={section}
          page={page}
          build={build}
        />
      )}
      <Related
        page={page}
        build={build}
      />
      {page.url === `/${section.slug}/` && (
        <UsedWith
          section={section}
          build={build}
        />
      )}
    </main>
  );
};

/** One of the site's own pages, outside every section: `/start/`, `/words/`. */
const SitePage = ({ page }: { page: Page }) => (
  <main
    id="main"
    className="page"
    data-pagefind-body=""
  >
    <h1 data-pagefind-meta="title">{page.heading ?? page.title}</h1>
    <PageTools page={page} />
    <div
      className="prose"
      dangerouslySetInnerHTML={{ __html: page.html }}
    />
  </main>
);

/** Search, and every guide under it, so that the page is useful without JavaScript. */
const Search = ({ page, build }: { page: Page; build: Build }) => (
  <main
    id="main"
    className="page"
  >
    <h1>{page.heading ?? page.title}</h1>
    <p className="lede">{page.description}</p>
    <Find
      build={build}
      id="q"
      label="What do you want to do?"
    />
    <noscript>
      <p>
        Search runs in your browser and needs JavaScript. Every guide is below.
      </p>
    </noscript>
    <h2>Every guide</h2>
    {sections
      .filter((section) => build.pages.has(`/${section.slug}/`))
      .map((section) => (
        <section
          key={section.slug}
          aria-labelledby={`all-${section.slug}`}
        >
          <h3 id={`all-${section.slug}`}>
            <a href={`/${section.slug}/`}>{section.package}</a>
          </h3>
          <ul className="contents">
            {pagesOf(section, build).flatMap((group) =>
              group.pages.map((item) => (
                <li key={item.url}>
                  <a href={item.url}>{item.title}</a>
                  <p>{item.description}</p>
                </li>
              )),
            )}
          </ul>
        </section>
      ))}
  </main>
);

const Missing = () => (
  <main
    id="main"
    className="home"
  >
    <section className="hero missing">
      <HeroArt />
      <h1>There is no page here</h1>
      <div className="hero-lede">
        <p>
          The address may have a typing mistake, or the page has gone. Every
          guide is listed on one page.
        </p>
        <a
          className="button"
          href={SEARCH}
        >
          See every guide
        </a>
      </div>
    </section>
  </main>
);

/** A whole page. */
export function Document({ page, build }: { page?: Page; build: Build }) {
  const shown = page ?? {
    url: "/404",
    title: "Page not found",
    navTitle: "",
    description: "There is no page at this address.",
    modified: "",
    html: "",
    headings: [],
  };
  let body: ReactNode = <Missing />;
  if (page?.section)
    body = (
      <Guide
        page={page}
        build={build}
      />
    );
  else if (page?.url === SEARCH)
    body = (
      <Search
        page={page}
        build={build}
      />
    );
  else if (page && page.url !== "/") body = <SitePage page={page} />;
  else if (page)
    body = (
      <Home
        page={page}
        build={build}
      />
    );
  return (
    <html lang="en">
      <Head
        page={shown}
        build={build}
        missing={!page}
      />
      <body>
        <a
          className="skip"
          href="#main"
        >
          Skip to the page
        </a>
        <Header build={build} />
        {/* Every page has the menu beside it on a wide screen, and in a drawer below that. */}
        <div className="frame">
          <SiteMenu
            here={shown.url}
            build={build}
          />
          {body}
        </div>
        <Footer
          page={page}
          build={build}
        />
      </body>
    </html>
  );
}
