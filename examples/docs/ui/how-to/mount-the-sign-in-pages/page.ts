import { mountAuthUi } from "@bunnery/ui/auth/mount";
import type { MountedUi } from "@bunnery/ui/auth/mount";
import "@bunnery/ui/auth/mount.css";
import { z } from "zod";

// Your page's own elements, from index.html.
function find<T extends Element>(selector: string, type: new () => T): T {
  const found = document.querySelector(selector);
  if (!(found instanceof type)) throw new Error(`index.html lacks ${selector}`);
  return found;
}
const content = find("#content", HTMLElement);
const status = find("#status", HTMLElement);
const action = find("#action", HTMLButtonElement);

// Your page's router: here, the address bar and history alone.
function go(path: string) {
  history.pushState(null, "", path);
  void show();
}
window.addEventListener("popstate", () => void show());

let pages: MountedUi | undefined;
const Session = z.object({ user: z.object({ name: z.string() }) }).nullable();

async function show() {
  if (location.pathname.startsWith("/account")) {
    if (pages === undefined) {
      content.replaceChildren();
      // The sign-in pages, drawn in your layout, under /account.
      pages = mountAuthUi(content, {
        configUrl: "/auth/config.json",
        basePath: "/account",
        onNavigate: go,
        // Your router moves on, with no page load.
        onSignedIn: ({ target }) => go(target),
        onSignedOut: ({ target }) => go(target),
      });
    } else {
      // Already shown: move it to the page, a path under /account.
      const path = location.pathname.slice("/account".length) || "/";
      pages.navigate(path + location.search);
    }
  } else {
    pages?.unmount();
    pages = undefined;
    content.textContent = "Welcome to Acme.";
  }

  // Your header, from better-auth's session.
  const answer = await fetch("/api/auth/get-session");
  const session = Session.parse(await answer.json());
  status.textContent = session
    ? `Signed in as ${session.user.name}`
    : "Signed out";
  action.textContent = session ? "Sign out" : "Sign in";
  action.onclick = () => go(session ? "/account/sign-out" : "/account/sign-in");
}

void show();
