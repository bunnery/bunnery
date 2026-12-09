/** All the script a page needs. Search is fetched when the reader asks for it. */
const root = document.documentElement;
const all = <T extends HTMLElement>(
  selector: string,
  within: ParentNode = document,
) => Array.from(within.querySelectorAll<T>(selector));
const remember = (key: string, value: string) => {
  try {
    localStorage[key] = value;
  } catch {}
};

const recall = (key: string) => {
  try {
    return localStorage[key] as string | undefined;
  } catch {}
};

/** Loads search into a field, the first time the field is used. */
const search = async (field: HTMLInputElement) => {
  try {
    ((await import(field.dataset.search!)) as typeof import("./search")).attach(
      field,
    );
  } catch {
    field.placeholder = "Search did not load. Press Enter";
  }
};

const copy = async (button: HTMLElement) => {
  const code = button.closest("figure")!.querySelector("pre")!;
  const plain = code.cloneNode(true) as HTMLElement;
  for (const tip of all(".tip", plain)) tip.remove();
  try {
    await navigator.clipboard.writeText(plain.textContent);
    button.textContent = "Copied";
  } catch {
    getSelection()!.selectAllChildren(code);
    button.textContent = "Press Ctrl+C";
  }
  setTimeout(() => (button.textContent = "Copy"), 2000);
};

/** Copies the page's Markdown copy. The link beside the button is the way without it. */
const copyPage = async (button: HTMLElement) => {
  if (button.dataset.state) return;
  const label = button.textContent;
  // Shorter words must not move the link beside it.
  button.style.minWidth = `${button.getBoundingClientRect().width}px`;
  const show = (state: string, text: string) => {
    button.dataset.state = state;
    button.textContent = text;
  };
  show("working", "Copying…");
  const markdown = fetch(button.dataset.copyPage!).then(async (answer) => {
    if (!answer.ok) throw new Error(answer.statusText);
    return new Blob([await answer.text()], { type: "text/plain" });
  });
  markdown.catch(() => {});
  try {
    // A ClipboardItem takes the text still on its way, so Safari keeps the click's permission.
    await (typeof ClipboardItem == "function"
      ? navigator.clipboard.write([
          new ClipboardItem({ "text/plain": markdown }),
        ])
      : navigator.clipboard.writeText(await (await markdown).text()));
    show("done", "Copied");
  } catch {
    show("failed", "Could not copy. Try again");
  }
  setTimeout(() => {
    delete button.dataset.state;
    button.textContent = label;
  }, 2500);
};

const theme = () => {
  const now =
    root.dataset.theme ??
    (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "");
  const next = now === "dark" ? "light" : "dark";
  const change = () => (root.dataset.theme = next);
  if (document.startViewTransition) document.startViewTransition(change);
  else change();
  remember("theme", next);
};

const selectTab = (tab: HTMLElement) => {
  const tabs = all("[role=tab]", tab.parentElement!);
  const panels = all(".tab", tab.closest(".tabs")!);
  tabs.forEach((other, index) => {
    other.ariaSelected = String(other === tab);
    other.tabIndex = other === tab ? 0 : -1;
    panels[index].hidden = other !== tab;
  });
};
for (const panel of all(".tab")) panel.role = "tabpanel";
for (const list of all(".tablist")) {
  const tabs = all("[role=tab]", list);
  selectTab(tabs.find((tab) => tab.textContent === recall("tab")) ?? tabs[0]);
}

addEventListener("click", ({ target }) => {
  const at = (selector: string) =>
    (target as Element).closest<HTMLElement>(selector);
  const button = at("button");
  if (at("[data-copy]")) void copy(button!);
  if (at("[data-copy-page]")) void copyPage(button!);
  if (at("[data-theme-button]")) theme();
  if (at("[role=tab]")) {
    selectTab(button!);
    remember("tab", button!.textContent);
  }
});
document.addEventListener("keydown", (event) => {
  const { key, target } = event;
  const at = target as HTMLElement;
  const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
  if (step && at.role === "tab") {
    const tabs = all("[role=tab]", at.parentElement!);
    const next = tabs.at((tabs.indexOf(at) + step) % tabs.length)!;
    next.click();
    next.focus();
  }
  if (key === "Escape") root.dataset.hush = "";
  if (
    (key === "/" && !at.closest("input")) ||
    (key === "k" && (event.ctrlKey || event.metaKey))
  ) {
    event.preventDefault();
    const field = all<HTMLInputElement>("[data-search]").find((one) =>
      one.checkVisibility(),
    );
    if (field) field.focus();
    else location.href = "/search/";
  }
});
// Escape hides the type under the pointer until the pointer moves on.
for (const type of ["pointerover", "focusin"])
  addEventListener(type, ({ target }) => {
    delete root.dataset.hush;
    if (type === "focusin" && (target as HTMLElement).dataset.search)
      void search(target as HTMLInputElement);
  });
// A search page opened with words, from a form or a link, searches at once.
if (location.search) for (const field of all("#q")) field.focus();
// A drawing wider than a phone opens on its middle, where the tree starts.
for (const box of all(".diagram.narrow"))
  box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
