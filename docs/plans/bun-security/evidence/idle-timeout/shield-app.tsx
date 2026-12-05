/** The page `shield.ts` drives: an app rendered through a portal into an element React does not place. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";

function Screen() {
  const [text, setText] = useState("");
  const [rows, setRows] = useState(["203.0.113.7"]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    (window as any).addRow = () => setRows((now) => [`198.51.100.${now.length}`, ...now]);
  }, []);
  return (
    <>
      {rows.map((row) => <p key={row} className="row">{row} is banned</p>)}
      <div id="scroll" style={{ height: 80, overflow: "auto" }}><div style={{ height: 900 }}>rows</div></div>
      <input id="uncontrolled" />
      <select id="select"><option>a</option><option>b</option></select>
      <dialog ref={dialog} onClose={() => { (window as any).closed = true; }}>
        <input id="controlled" value={text} onChange={(event) => setText(event.target.value)} />
        <span id="echo">{text}</span>
      </dialog>
    </>
  );
}

const root = document.getElementById("root")!;
const stage = document.createElement("div");
stage.id = "stage";
root.append(stage);
const reactRoot = document.createElement("div");
root.append(reactRoot);
createRoot(reactRoot).render(createPortal(<Screen />, stage));
