/** Search, in a field that a page already has. A page fetches this when a field gets the focus. */

/** The part of Pagefind's browser code that we use. */
interface Pagefind {
  debouncedSearch: (
    words: string,
  ) => Promise<{ results: { data: () => Promise<Found> }[] } | null>;
}

/** One page that matches. */
interface Found {
  url: string;
  /** Safe HTML: Pagefind escapes the page's text and marks the words. */
  excerpt: string;
  meta: { title: string; package?: string };
}

const WELCOME = "Say what you want to do, in a word or two.";
let tries = 0;
let engine: Promise<Pagefind> | undefined;

/** Loads the index. After a failure the next call asks again, from a fresh address. */
const load = () =>
  (engine ??= (
    import(`/pagefind/pagefind.js?${tries}`) as Promise<Pagefind>
  ).catch((error: unknown) => {
    engine = undefined;
    tries++;
    throw error;
  }));

const item = ({ url, excerpt, meta }: Found) => {
  const row = document.createElement("li");
  row.innerHTML = `<a><strong></strong><small></small><span>${excerpt}</span></a>`;
  row.querySelector("a")!.href = url;
  row.querySelector("strong")!.textContent = meta.title;
  row.querySelector("small")!.textContent = meta.package ?? "";
  return row;
};

const attached = new WeakSet<HTMLInputElement>();

/** Makes a field search as the reader types, with the answers just under it. */
export function attach(input: HTMLInputElement) {
  if (attached.has(input)) return;
  attached.add(input);
  const form = input.form!;
  const panel = document.createElement("div");
  panel.className = "found";
  panel.innerHTML = `<p role="status"></p><ul></ul>`;
  form.append(panel);
  const status = panel.querySelector("p")!;
  const list = panel.querySelector("ul")!;

  const run = async () => {
    const words = input.value.trim();
    if (!words) {
      status.textContent = WELCOME;
      list.replaceChildren();
      return;
    }
    // Three grey rows, in the shape of what is coming, unless results already show.
    if (!list.querySelector("a")) {
      status.textContent = "Searching…";
      list.innerHTML = `<li class="waiting"></li>`.repeat(3);
    }
    try {
      const answer = await (await load()).debouncedSearch(words);
      const found = await Promise.all(
        (answer?.results ?? []).slice(0, 8).map((one) => one.data()),
      );
      // Null: the reader typed more in the meantime, and that search will answer.
      if (!answer || words !== input.value.trim()) return;
      list.replaceChildren(...found.map(item));
      status.textContent = found.length
        ? `${found.length} ${found.length === 1 ? "page" : "pages"}`
        : `Nothing matches “${words}”. Try one word, such as “limit”.`;
    } catch {
      list.innerHTML = `<li><button type="button">Try again</button></li>`;
      list.querySelector("button")!.onclick = () => void run();
      status.textContent = "Search did not load. Check your connection.";
    }
  };

  input.oninput = () => void run();
  form.onkeydown = (event) => {
    const links = [...list.querySelectorAll("a")];
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    const step =
      event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    // Escape puts the answers away, wherever in them the focus is.
    if (event.key === "Escape") (document.activeElement as HTMLElement).blur();
    // With answers showing, Enter opens the first; without, the form goes to the search page.
    if (event.key === "Enter" && event.target === input && links[0]) {
      event.preventDefault();
      links[0].click();
    }
    if (!step || !links.length) return;
    event.preventDefault();
    (links[at + step] ?? input).focus();
  };
  if (location.pathname === "/search/")
    input.value ||= new URLSearchParams(location.search).get("q") ?? "";
  void run();
}
