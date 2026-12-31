import { mountJobsUi } from "@bunnery/ui/jobs/mount";

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`No #${id} element`);
  return element;
}
const content = byId("content");
const base = "/admin/jobs";
let ui: ReturnType<typeof mountJobsUi> | undefined;

// Your router: show the dashboard under /admin/jobs, and
// your own page anywhere else.
function show(path: string) {
  if (!path.startsWith(base)) {
    ui?.unmount();
    ui = undefined;
    content.textContent = "Welcome to the back office.";
    return;
  }
  if (ui === undefined) {
    content.textContent = "";
    ui = mountJobsUi(content, {
      apiBase: "/admin/jobs-api",
      basePath: base,
      // The dashboard hands you each move: you own history.
      onNavigate: (to, { replace }) => {
        if (replace) history.replaceState(null, "", to);
        else history.pushState(null, "", to);
      },
    });
  }
  // navigate() takes the path under basePath.
  ui.navigate(path.slice(base.length) || "/");
}

// Your menu's links, and the browser's back and forward.
document.querySelectorAll("nav a").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    const to = link.getAttribute("href") ?? "/admin";
    history.pushState(null, "", to);
    show(to);
  });
});
addEventListener("popstate", () => {
  show(location.pathname + location.search);
});

show(location.pathname + location.search);
