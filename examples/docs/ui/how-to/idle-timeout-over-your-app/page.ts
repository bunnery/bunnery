import { mountIdleTimeout } from "@bunnery/ui/idle/mount";

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`No #${id} element`);
  return element;
}

// The warning, the lock screen and the signed-out screen,
// over your app, whatever draws it.
const idle = mountIdleTimeout(byId("app"), {
  apiBase: "/admin/security-api",
  appName: "Back office",
  who: "Ada",
  onSignIn: () => location.assign("/sign-in"),
});

byId("sign-out").addEventListener("click", () => {
  void idle.signOut();
});
