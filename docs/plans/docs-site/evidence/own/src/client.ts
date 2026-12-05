/** All the script a page ships: copy, tabs, theme and search. */
const $$ = <T extends Element>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];
for (const b of $$<HTMLButtonElement>(".copy")) {
  b.hidden = false;
  b.onclick = async () => {
    await navigator.clipboard.writeText(b.closest("figure")!.querySelector("pre")!.innerText);
    b.textContent = "Copied";
    setTimeout(() => (b.textContent = "Copy"), 1500);
  };
}
let uid = 0;
for (const tabs of $$(".tabs")) {
  const buttons = $$<HTMLButtonElement>("[role=tab]", tabs);
  const panels = $$<HTMLElement>(".tab", tabs);
  const select = (i: number, focus = false) => {
    buttons.forEach((b, n) => { b.ariaSelected = String(n === i); b.tabIndex = n === i ? 0 : -1; panels[n].hidden = n !== i; });
    if (focus) buttons[i].focus();
  };
  buttons.forEach((b, i) => {
    panels[i].id = `tab-${uid++}`; panels[i].role = "tabpanel"; panels[i].ariaLabel = b.textContent;
    b.setAttribute("aria-controls", panels[i].id);
    b.onclick = () => { select(i); try { localStorage.tab = b.textContent; } catch {} };
    b.onkeydown = (e) => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (d) select((i + d + buttons.length) % buttons.length, true); };
  });
  let saved: string | undefined; try { saved = localStorage.tab; } catch {}
  select(Math.max(0, buttons.findIndex((b) => b.textContent === saved)));
}
const theme = document.querySelector<HTMLButtonElement>("#theme")!;
const dark = () => (document.documentElement.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
theme.hidden = false; theme.textContent = dark() ? "Light" : "Dark";
theme.onclick = () => { const t = dark() ? "light" : "dark"; document.documentElement.dataset.theme = t; try { localStorage.theme = t; } catch {} theme.textContent = t === "dark" ? "Light" : "Dark"; };
const opener = document.querySelector<HTMLButtonElement>("#search")!;
const dialog = document.querySelector<HTMLDialogElement>("#find")!;
opener.hidden = false;
opener.onclick = async () => {
  dialog.showModal();
  const path = "/pagefind/pagefind.js";
  const pf = await import(path);
  const input = dialog.querySelector("input")!, list = dialog.querySelector("ul")!;
  input.oninput = async () => {
    const found = await pf.debouncedSearch(input.value);
    if (!found) return;
    const hits = await Promise.all(found.results.slice(0, 8).map((r: { data(): Promise<{ url: string; meta: { title: string }; excerpt: string }> }) => r.data()));
    list.innerHTML = hits.length ? hits.map((h) => `<li><a href="${h.url}"><b>${h.meta.title}</b><span>${h.excerpt}</span></a></li>`).join("") : `<li>Nothing matches. Try one word, such as "limit".</li>`;
  };
};
export {};
