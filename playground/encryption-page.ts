/**
 * The encryption page (`GET /playground/encryption`, `encryption.ts`): plain
 * HTML and an inline script. A message, with a file or without, is sent in
 * plain text and encrypted; below it, side by side, is what everybody on the
 * way had and what the server read. A second form does the same on a WebSocket
 * channel. Like the cache lab's page, it is a string; only the packages it
 * uses in the browser are bundled (`encryption-browser.ts`).
 *
 * It shows the public key alone. The encrypted side is drawn as the inside of
 * an envelope, with the hatching that keeps a letter from showing through.
 */
import { ENCRYPTION_BASE, MAX_NOTE } from "./encryption-contract";

/** The largest file that the page sends: 1 MB. */
export const MAX_FILE = 1024 * 1024;

const STYLE = `
:root{color-scheme:light dark;view-transition-name:none;
--sky:light-dark(#e9eef4,#0f1a2b);--paper:light-dark(#ffffff,#18253a);--ink:light-dark(#15243b,#e4ebf5);--quiet:light-dark(#4d5e76,#a3b3ca);
--blue:light-dark(#204d8f,#9bbdf0);--on-blue:light-dark(#ffffff,#0f1a2b);--tint:light-dark(#204d8f24,#9bbdf01f);--line:light-dark(#b4c1d1,#3a4c68);--field:light-dark(#7286a0,#7288a8);
--red:light-dark(#a52217,#ffa79c);--mark:light-dark(#ffd5cf,#6b241c)}
*{box-sizing:border-box}
body{margin:0;background:var(--sky);color:var(--ink);font:1rem/1.5 "Gill Sans Nova","Gill Sans",Seravek,Ubuntu,Calibri,"DejaVu Sans",sans-serif}
main{max-width:72rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:clamp(1.9rem,1.3rem + 2.4vw,2.9rem);line-height:1.1;font-weight:600;letter-spacing:-.015em;margin:0 0 .75rem;text-wrap:balance}
h2{font-size:1.45rem;line-height:1.25;font-weight:600;margin:3.5rem 0 .25rem}
h3{font-size:1.2rem;line-height:1.3;font-weight:600;margin:0}
h4{font-size:1rem;font-weight:600;margin:1.25rem 0 .35rem}
p{max-width:65ch;margin:0 0 .75rem}code,pre{font-family:ui-monospace,"Cascadia Code","Source Code Pro",Menlo,"DejaVu Sans Mono",monospace;font-size:.8125rem}
.quiet{color:var(--quiet)}
form{display:grid;gap:1rem;max-width:40rem;margin-top:1.25rem}
label{display:block;font-weight:600;margin-bottom:.3rem}.hint{font-weight:400;color:var(--quiet)}
textarea,input{width:100%;font:inherit;color:inherit;background:var(--paper);border:1px solid var(--field);border-radius:4px;padding:.6rem .75rem;transition:border-color .15s}
textarea{min-height:5.5rem;resize:vertical}
::placeholder{color:var(--quiet);opacity:1}
textarea:hover,input:hover{border-color:var(--blue)}[aria-invalid=true]{border-color:var(--red)}
input[type=file]{padding:.35rem}input[type=file]::file-selector-button{font:inherit;min-height:2.25rem;margin-right:.75rem;padding:0 .9rem;border:0;border-radius:3px;background:var(--tint);color:var(--ink);cursor:pointer}
button{font:inherit;font-weight:600;min-height:2.75rem;padding:.5rem 1.25rem;border:1px solid var(--blue);border-radius:4px;background:var(--blue);color:var(--on-blue);cursor:pointer;transition:opacity .15s}
button:hover{opacity:.88}button[aria-disabled=true]{opacity:.6;cursor:progress}
.buttons{display:flex;flex-wrap:wrap;gap:.6rem}[hidden]{display:none}
button.second{background:none;color:var(--blue)}
:is(button,textarea,input,a,pre):focus-visible{outline:3px solid var(--blue);outline-offset:2px}
.bad{color:var(--red);margin:.35rem 0 0;display:grid;grid-template-rows:1fr;transition:grid-template-rows .18s,opacity .18s,margin .18s}
.bad:empty{grid-template-rows:0fr;opacity:0;margin:0}
.out{margin-top:1.5rem;min-height:7rem}
#out-request{view-transition-name:request}#out-channel{view-transition-name:channel}
::view-transition{pointer-events:none}::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){animation-duration:.2s}
.empty,.failed{border:1px dashed var(--field);border-radius:4px;padding:1.5rem 1.25rem;margin:0;max-width:none}
.failed{border-style:solid;border-color:var(--red)}.failed p:last-child{margin:0}
.pair{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:repeat(4,auto);gap:0 2rem}
.way{display:grid;grid-row:span 4;grid-template-rows:subgrid;align-content:start;min-width:0}
.way>*{min-width:0}.verdict{margin:.15rem 0 0}.plain .verdict b{color:var(--red)}.sealed .verdict b{color:var(--blue)}
.leg{background:var(--paper);border:1px solid var(--line);border-radius:3px;display:flex;flex-direction:column}
.leg p{margin:0;max-width:none;padding:.5rem .85rem;font-size:.875rem;color:var(--quiet);overflow-wrap:anywhere;border-bottom:1px solid var(--line)}
pre{margin:0;padding:.75rem .85rem;white-space:pre-wrap;overflow-wrap:anywhere;max-height:15rem;overflow:auto;line-height:1.55}
mark{background:var(--mark);color:inherit;padding:.1em .15em;border-radius:2px}
.sealed .leg{border:2px solid var(--blue);color:var(--blue);background:repeating-linear-gradient(45deg,var(--tint) 0 1px,#0000 1px 6px),repeating-linear-gradient(-45deg,var(--tint) 0 1px,#0000 1px 6px),var(--paper)}
.sealed .leg p{background:var(--paper);border-bottom:0}
.sealed .leg.there p{padding-bottom:0}
.flap{display:none;height:1.75rem;background:linear-gradient(to bottom right,var(--paper) calc(50% - 1px),var(--blue) calc(50% - .5px) calc(50% + .5px),#0000 calc(50% + 1px)) right/50% 100% no-repeat,linear-gradient(to bottom left,var(--paper) calc(50% - 1px),var(--blue) calc(50% - .5px) calc(50% + .5px),#0000 calc(50% + 1px)) left/50% 100% no-repeat}
.sealed .there .flap{display:block}
dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:.2rem .9rem;background:var(--paper);border:1px solid var(--line);border-radius:3px;padding:.75rem .85rem}
dt{color:var(--quiet)}dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}
.wait{border-radius:3px;background:linear-gradient(100deg,var(--line) 40%,var(--paper) 50%,var(--line) 60%) 0 0/300% 100%;opacity:.55;animation:wait 1.4s linear infinite}
.wait.name{height:1.5rem;width:9rem}.wait.say{height:1.2rem;margin-top:.5rem;width:80%}.wait.box{height:12rem;margin-top:2.4rem}.wait.read{height:4rem;margin-top:2.4rem}
@keyframes wait{from{background-position:100% 0}to{background-position:0 0}}
details{margin-top:1rem}summary{cursor:pointer;min-height:1.75rem}details pre{max-height:8rem;background:var(--paper);border:1px solid var(--line);border-radius:3px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media (max-width:44rem){main{padding-top:1.75rem}.pair{display:block}.way{display:block}.way+.way{margin-top:2.5rem}}
@media (prefers-reduced-motion:reduce){*,::before,::after{transition:none!important;animation:none!important}}
`;

/** The page's script; `cfg` is the JSON in `#config`. */
const SCRIPT = String.raw`
const cfg = JSON.parse(document.getElementById("config").textContent);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const still = matchMedia("(prefers-reduced-motion: reduce)");
const size = (n) => n < 1024 ? n + " bytes" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB";
const newId = () => crypto.randomUUID().slice(0, 6);
let ways;
/** The browser's half of the packages, loaded by the first message. */
const load = async () => ways ??= (await import(cfg.base + "/app.js")).connect(location.origin, cfg.publicKey);

/** Changes what is in a part of the page, fading from the old to the new. */
function put(part, html) {
  const change = () => {
    const held = part.contains(document.activeElement);
    part.innerHTML = html;
    // The button that was pressed here is gone: the next one is the form's.
    if (held) $(part.id.slice(4)).querySelector("button").focus({ preventScroll: true });
  };
  if (still.matches || !document.startViewTransition) change();
  // One that another takes the place of has made its change all the same.
  else document.startViewTransition(change).ready.catch(() => {});
}

/** Text with the message's own words marked, so that they stand out. */
function marked(text, read) {
  const words = [...read.note.split(/\r?\n/), read.file?.name, ...(read.file?.start ?? "").split(/\r?\n/)].filter(Boolean);
  for (const word of new Set(words.flatMap((w) => [w, JSON.stringify(w).slice(1, -1)])))
    text = text.split(word).join("\u0001" + word + "\u0002");
  return esc(text).replaceAll("\u0001", "<mark>").replaceAll("\u0002", "</mark>");
}

function leg(which, title, part, read, address) {
  return "<h4>" + title + '</h4><div class="leg ' + which + '"><p>' +
    (address ? esc(address) + "<br>" : "") + (part.type ? esc(part.type.split(";")[0]) + ", " : "") + size(part.size) +
    '</p><div class="flap"></div><pre tabindex="0" aria-label="' + title + '">' + (part.readable ? marked(part.shown, read) : esc(part.shown)) + "</pre></div>";
}

function way(name, title, address, { there, back, read }) {
  const seen = there.readable || back.readable;
  return '<section class="way ' + name + '" aria-label="' + title + '"><div><h3>' + title + '</h3><p class="verdict">' +
    (seen ? "<b>Everybody on the way can read it.</b> Your own words are marked." : "<b>Nobody on the way can read it.</b> The address" + (there.type ? ", the type" : "") + " and the size still show.") + "</p></div><div>" +
    leg("there", "On the way to the server", there, read, address) + "</div><div><h4>What the server read</h4><dl>" +
    (read.note ? "<dt>Message</dt><dd>" + esc(read.note) + "</dd>" : "") +
    (read.file ? "<dt>File</dt><dd>" + esc(read.file.name) + "</dd><dt>Type</dt><dd>" + esc(read.file.type) + "</dd><dt>Size</dt><dd>" + size(read.file.size) + "</dd>" +
      (read.file.start ? "<dt>Starts</dt><dd>" + esc(read.file.start) + "</dd>" : "") : "") +
    "</dl></div><div>" + leg("back", "On the way back to you", back, read) + "</div></section>";
}

const WAIT = '<div class="pair">' + '<div class="way"><div><div class="wait name"></div><div class="wait say"></div></div><div class="wait box"></div><div class="wait read"></div></div>'.repeat(2) + '</div><p class="sr">Sending…</p>';

/** What was kept of the message on its way. */
async function seen(id) {
  const answer = await fetch(cfg.base + "/seen/" + id);
  if (!answer.ok) throw new Error((await answer.json()).error);
  return answer.json();
}

/** Runs one form: checks it, sends it, and shows both ways or what went wrong. */
function run(name, check, send) {
  const form = $(name), button = form.querySelector("button"), out = $("out-" + name), label = button.textContent;
  let tried = false;
  form.addEventListener("input", () => { if (tried) check(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.getAttribute("aria-disabled") === "true") return;
    tried = true;
    const wrong = check();
    if (wrong) return wrong.focus();
    button.setAttribute("aria-disabled", "true");
    button.textContent = "Sending…";
    out.setAttribute("aria-busy", "true");
    // A quick answer takes the place of the last one; a slow one shows that it is coming.
    const slow = setTimeout(() => put(out, WAIT), 150);
    try {
      const html = await send();
      clearTimeout(slow);
      put(out, '<div class="pair">' + html + "</div>");
      tried = false;
    } catch (error) {
      clearTimeout(slow);
      put(out, '<div class="failed" role="alert"><p><b>The message was not sent.</b> ' + esc(reason(error)) +
        '</p><p><button type="submit" form="' + name + '" class="second">Try again</button></p></div>');
    } finally {
      button.removeAttribute("aria-disabled");
      button.textContent = label;
      out.removeAttribute("aria-busy");
    }
  });
}

function reason(error) {
  if (error instanceof TypeError) return "The playground does not answer. Check that it is still running.";
  if (error.message.includes("DECRYPTION_FAILED")) return "The playground has new keys since it was restarted. Reload this page.";
  return error.message;
}

/** Says what is wrong with a field, under it, and answers the field. */
function say(field, text) {
  field.setAttribute("aria-invalid", String(text !== ""));
  $(field.id + "-bad").textContent = text;
  return text === "" ? undefined : field;
}
const tooLong = (text) => text.length > cfg.maxNote ? "Use at most " + cfg.maxNote + " characters; this has " + text.length + "." : "";

run("request", () => {
  const note = $("note"), file = $("file"), chosen = file.files[0];
  const a = say(note, note.value.trim() === "" && !chosen ? "Write a message, or pick a file below." : tooLong(note.value));
  const b = say(file, chosen && chosen.size > cfg.maxFile ? "Pick a file of at most 1 MB; this one has " + size(chosen.size) + "." : "");
  return a ?? b;
}, async () => {
  const { secureFetch } = await load();
  const one = async (name, title, send) => {
    const id = newId(), path = cfg.base + "/wire/" + name + "/" + id;
    const body = new FormData();
    body.append("note", $("note").value);
    if ($("file").files[0]) body.append("file", $("file").files[0]);
    const reply = await send(path, { method: "POST", body });
    const answer = await reply.json().catch(() => ({}));
    if (!reply.ok) throw new Error(answer.code ?? answer.detail ?? answer.error ?? "The server answered " + reply.status + ".");
    return way(name === "plain" ? "plain" : "sealed", title, "POST " + path, await seen(id));
  };
  return (await Promise.all([
    one("plain", "In plain text", (path, init) => fetch(path, init)),
    one("encrypted", "Encrypted", secureFetch),
  ])).join("");
});

$("clear").onclick = () => {
  $("file").value = "";
  $("file").dispatchEvent(new Event("input", { bubbles: true }));
  $("file").focus();
};
$("file").addEventListener("input", () => { $("clear").hidden = $("file").files.length === 0; });

const rooms = {};
run("channel", () => {
  const said = $("said");
  return say(said, said.value.trim() === "" ? "Write what to say on the channel." : tooLong(said.value));
}, async () => {
  const connect = await load();
  const one = async (name, title) => {
    const room = rooms[name] ??= { id: newId() };
    room.channel ??= connect[name](room.id);
    try {
      await room.channel.request("say", { text: $("said").value }, { timeout: 8000 });
    } catch (error) {
      // The next try connects again.
      room.channel.close();
      delete rooms[name];
      throw error;
    }
    return way(name === "open" ? "plain" : "sealed", title, "WebSocket " + cfg.base + "/wire/" + name + "/" + room.id, await seen(room.id));
  };
  return (await Promise.all([one("open", "In plain text"), one("sealed", "Encrypted")])).join("");
});
`;

/** The page. `nonce` lets its own script and style run under the page's policy. */
export function encryptionPage(publicKey: string, nonce: string): string {
  const config = {
    base: ENCRYPTION_BASE,
    publicKey,
    maxNote: MAX_NOTE,
    maxFile: MAX_FILE,
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Playground encryption</title>
<style nonce="${nonce}">${STYLE}</style></head><body><main>
<h1>See what travels when you send a message</h1>
<p>HTTPS protects a message up to the first machine that opens it, which is often a CDN or a gateway and not your own
server. <code>@bunnery/encryption</code> encrypts it in the page, so only the server with the private key can read it.</p>
<p class="quiet">Here everything goes through a relay that keeps a copy of what it passes on. Send something, and read
the relay's copy of it.</p>

<form id="request" novalidate>
<div><label for="note">Message</label>
<textarea id="note" name="note" autocomplete="off" aria-describedby="note-bad" placeholder="The spare key is under the blue flower pot"></textarea>
<p class="bad" id="note-bad" aria-live="polite"></p></div>
<div><label for="file">File <span class="hint">(optional, up to 1 MB)</span></label>
<input type="file" id="file" name="file" aria-describedby="file-bad">
<p class="bad" id="file-bad" aria-live="polite"></p></div>
<div class="buttons"><button>Send it both ways</button><button type="button" class="second" id="clear" hidden>Remove the file</button></div>
</form>
<div class="out" id="out-request" aria-live="polite"><p class="empty">Nothing has been sent yet. Once you send your message, the
relay's copies show here: the plain one beside the encrypted one.</p></div>

<h2>On a WebSocket channel</h2>
<p class="quiet">The same on an open connection: one channel in plain text, and one whose contract says
<code>encrypted: true</code>.</p>
<form id="channel" novalidate>
<div><label for="said">Channel message</label>
<input type="text" id="said" name="said" autocomplete="off" aria-describedby="said-bad" placeholder="The courier is at the gate">
<p class="bad" id="said-bad" aria-live="polite"></p></div>
<div><button>Say it on both channels</button></div>
</form>
<div class="out" id="out-channel" aria-live="polite"><p class="empty">Nothing has been said yet. Both channels connect when you
say something, and the relay's copies show here.</p></div>

<h2>The key this page uses</h2>
<p>The public key, which anyone may have. The private key was made when the playground started, stays in its memory, and
is gone when it stops.</p>
<details><summary>Show the public key</summary><pre tabindex="0">${publicKey}</pre></details>
</main>
<script type="application/json" id="config">${JSON.stringify(config).replaceAll("<", "\\u003c")}</script>
<script type="module" nonce="${nonce}">${SCRIPT}</script>
</body></html>`;
}
